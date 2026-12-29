import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ConflictError, createRadarApi, isSafeAvatarPath, MUTABLE_FIELDS, RadarApiError, sanitizeError, sniffImageType } from '../src/lib/api';
import { AUTH_STORAGE_KEY, createSupabase, validatePublicKey, validateSupabaseUrl, withTimeout } from '../src/lib/supabase';
import type { Versioned } from '../src/lib/types';

// Isolated SDK fake: records every builder call; proves request shape only, not real Supabase/RLS behaviour.
type Result = { data: unknown; error: unknown; status?: number; count?: number | null };
interface Call { table: string; ops: [string, ...unknown[]][]; }

function fakeClient(respond: (call: Call) => Result | Promise<Result>) {
  const calls: Call[] = [];
  const channels: { name: string; ons: unknown[]; cb?: (s: string) => void }[] = [];
  const removed: unknown[] = [];
  const builder = (table: string) => {
    const call: Call = { table, ops: [] };
    calls.push(call);
    const proxy: any = new Proxy({}, {
      get(_t, prop: string) {
        if (prop === 'then') return (ok: (v: Result) => unknown, bad: (e: unknown) => unknown) => Promise.resolve().then(() => respond(call)).then(ok, bad);
        return (...args: unknown[]) => { call.ops.push([prop, ...args]); return proxy; };
      },
    });
    return proxy;
  };
  const client = {
    from: builder,
    channel(name: string) {
      const ch: any = { name, ons: [] as unknown[] };
      ch.on = (...args: unknown[]) => { ch.ons.push(args); return ch; };
      ch.subscribe = (cb: (s: string) => void) => { ch.cb = cb; return ch; };
      channels.push(ch);
      return ch;
    },
    removeChannel: (ch: unknown) => { removed.push(ch); return Promise.resolve('ok'); },
    storage: { from: (bucket: string) => ({ download: (path: string) => respond({ table: `storage:${bucket}`, ops: [['download', path]] }) }) },
  };
  return { client: client as unknown as SupabaseClient, calls, channels, removed };
}

const U = '11111111-1111-4111-8111-111111111111';
const P = '22222222-2222-4222-8222-222222222222';
const G = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const ID = '55555555-5555-4555-8555-555555555555';
const identity = { userId: U, groupId: G };
const op = (call: Call, name: string) => call.ops.filter(o => o[0] === name);
const eqs = (call: Call) => Object.fromEntries(op(call, 'eq').map(([, k, v]) => [k, v]));
const timeoutError = { data: null, error: { message: 'TimeoutError: signal timed out', code: '' }, status: 0 };

function snapshotResponder(overrides: Record<string, (call: Call) => Result> = {}) {
  return (call: Call): Result => {
    if (overrides[call.table]) return overrides[call.table](call);
    if (call.table === 'group_members') return { data: [{ group_id: G, user_id: U }], error: null };
    if (call.table === 'groups') return { data: { id: G, name: 'Casal' }, error: null };
    return { data: [], error: null, count: 0 };
  };
}

describe('supabase config', () => {
  it('accepts only https project origin, localhost only in dev', () => {
    expect(validateSupabaseUrl('https://abcd1234.supabase.co', false)).toBe('https://abcd1234.supabase.co');
    expect(() => validateSupabaseUrl('http://abcd.supabase.co', false)).toThrow();
    expect(() => validateSupabaseUrl('https://abcd.supabase.co.evil.com', false)).toThrow();
    expect(() => validateSupabaseUrl('https://abcd.supabase.co/rest/v1', false)).toThrow();
    expect(() => validateSupabaseUrl('https://user:pw@abcd.supabase.co', false)).toThrow();
    expect(() => validateSupabaseUrl('http://localhost:54321', false)).toThrow();
    expect(validateSupabaseUrl('http://127.0.0.1:54321', true)).toBe('http://127.0.0.1:54321');
    expect(() => validateSupabaseUrl(undefined, true)).toThrow();
  });

  it('accepts publishable/anon and rejects secret/service_role keys', () => {
    const jwt = (role: string) => `x.${btoa(JSON.stringify({ role })).replace(/=+$/, '')}.y`;
    expect(validatePublicKey('sb_publishable_abc_123')).toBe('sb_publishable_abc_123');
    expect(validatePublicKey(jwt('anon'))).toBe(jwt('anon'));
    expect(() => validatePublicKey('sb_secret_abc')).toThrow(/secreta/);
    expect(() => validatePublicKey(jwt('service_role'))).toThrow(/service_role/);
    expect(() => validatePublicKey(jwt('authenticated'))).toThrow();
    expect(() => validatePublicKey('garbage')).toThrow();
  });

  it('returns null client with message when env missing, without echoing the key', () => {
    const r = createSupabase({ url: 'https://abcd.supabase.co', key: 'sb_secret_TOPSECRET', dev: false });
    expect(r.client).toBeNull();
    expect(r.error).not.toContain('TOPSECRET');
    expect(createSupabase({ dev: false }).client).toBeNull();
  });

  it('creates client with own storageKey and pkce', () => {
    const r = createSupabase({ url: 'https://abcd.supabase.co', key: 'sb_publishable_x', dev: false });
    expect(r.error).toBeNull();
    expect((r.client as any).auth.storageKey).toBe(AUTH_STORAGE_KEY);
    expect((r.client as any).auth.flowType).toBe('pkce');
  });

  it('timeout fetch keeps headers and merges caller signal', async () => {
    const base = vi.fn(async (_i: RequestInfo | URL, init?: RequestInit) => new Response(String(init?.signal instanceof AbortSignal)));
    const caller = new AbortController();
    await withTimeout(base as unknown as typeof fetch, 50)('https://x.supabase.co', { headers: { apikey: 'k' }, signal: caller.signal });
    const init = base.mock.calls[0][1]!;
    expect(init.headers).toEqual({ apikey: 'k' });
    caller.abort();
    expect(init.signal!.aborted).toBe(true);
  });
});

describe('loadSnapshot', () => {
  it('scopes every table by group and gifts by owner too', async () => {
    const f = fakeClient(snapshotResponder());
    const snap = await createRadarApi(() => f.client).loadSnapshot(U);
    expect(snap.group.id).toBe(G);
    expect(eqs(f.calls.find(c => c.table === 'group_members')!)).toEqual({ user_id: U });
    for (const t of ['profiles', 'places', 'events', 'interests', 'place_seen', 'shopping_items', 'event_comments', 'special_dates']) {
      expect(eqs(f.calls.find(c => c.table === t)!)).toEqual({ group_id: G });
    }
    expect(eqs(f.calls.find(c => c.table === 'gifts')!)).toEqual({ group_id: G, owner_id: U });
  });

  it('requires exactly one membership', async () => {
    for (const rows of [[], [{ group_id: G, user_id: U }, { group_id: OTHER, user_id: U }]]) {
      const f = fakeClient(snapshotResponder({ group_members: () => ({ data: rows, error: null }) }));
      await expect(createRadarApi(() => f.client).loadSnapshot(U)).rejects.toMatchObject({ kind: 'membership' });
    }
  });

  it('rejects the whole snapshot if any table fails', async () => {
    const f = fakeClient(snapshotResponder({ events: () => ({ data: null, error: { message: 'select * from events where secret', code: 'XX000' }, status: 500 }) }));
    const err = await createRadarApi(() => f.client).loadSnapshot(U).catch(e => e);
    expect(err).toBeInstanceOf(RadarApiError);
    expect(err.message).not.toContain('select');
  });

  it('rejects if a gift of another owner slips past RLS', async () => {
    const f = fakeClient(snapshotResponder({ gifts: () => ({ data: [{ id: ID, group_id: G, owner_id: P }], error: null, count: 1 }) }));
    await expect(createRadarApi(() => f.client).loadSnapshot(U)).rejects.toMatchObject({ kind: 'inconsistent' });
  });

  it('paginates beyond 1000 rows and detects truncation', async () => {
    const rows = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ id: `p${from + i}`, group_id: G }));
    const f = fakeClient(snapshotResponder({
      places: c => {
        const [, from] = op(c, 'range')[0] as [string, number, number];
        return { data: rows(from === 0 ? 1000 : 500, from), error: null, count: from === 0 ? 1500 : null };
      },
    }));
    const snap = await createRadarApi(() => f.client).loadSnapshot(U);
    expect(snap.places).toHaveLength(1500);
    expect(f.calls.filter(c => c.table === 'places').map(c => op(c, 'range')[0].slice(1))).toEqual([[0, 999], [1000, 1999]]);

    const short = fakeClient(snapshotResponder({
      places: c => (op(c, 'range')[0][1] === 0 ? { data: rows(1000, 0), error: null, count: 1200 } : { data: [], error: null }),
    }));
    await expect(createRadarApi(() => short.client).loadSnapshot(U)).rejects.toMatchObject({ kind: 'inconsistent' });

    const huge = fakeClient(snapshotResponder({ places: () => ({ data: rows(1000, 0), error: null, count: 999_999 }) }));
    await expect(createRadarApi(() => huge.client).loadSnapshot(U)).rejects.toMatchObject({ kind: 'limit' });
  });

  it('throws config error when client is null', async () => {
    await expect(createRadarApi(() => null).loadSnapshot(U)).rejects.toMatchObject({ kind: 'config' });
  });
});

describe('saveEntity create', () => {
  it('whitelists payload and overrides spoofed identity fields', async () => {
    const f = fakeClient(c => ({ data: { ...(op(c, 'insert')[0][1] as object), version: 1 }, error: null }));
    await createRadarApi(() => f.client).saveEntity('gifts',
      { recipient: 'Laura', idea: 'Livro', owner_id: P, group_id: OTHER, id: OTHER, version: 9, hacked: true }, undefined, identity);
    const payload = op(f.calls[0], 'insert')[0][1] as Record<string, unknown>;
    expect(payload).toMatchObject({ recipient: 'Laura', idea: 'Livro', owner_id: U, group_id: G });
    expect(payload.id).not.toBe(OTHER);
    expect(payload).not.toHaveProperty('version');
    expect(payload).not.toHaveProperty('hacked');
    expect(payload).not.toHaveProperty('author_id');
  });

  it('reconciles a retry that hits duplicate key after an earlier timeout', async () => {
    let n = 0;
    let stored: Record<string, unknown> | null = null;
    const f = fakeClient(c => {
      if (op(c, 'insert').length) {
        if (n++ === 0) return timeoutError;
        stored = { ...(op(c, 'insert')[0][1] as object), version: 1 };
        return { data: null, error: { code: '23505', message: 'dup' }, status: 409 };
      }
      return { data: stored, error: null };
    });
    const api = createRadarApi(() => f.client);
    await expect(api.saveEntity('places', { title: 'Pizza', author_id: P }, undefined, identity)).rejects.toMatchObject({ kind: 'timeout' });
    await api.saveEntity('places', { title: 'Pizza', author_id: OTHER }, undefined, identity);
    const ids = f.calls.filter(c => op(c, 'insert').length).map(c => (op(c, 'insert')[0][1] as any).id);
    expect(ids[0]).toBe(ids[1]);
  });

  it('reuses id for an equal rebuilt object while outcome is unknown, fresh id after success', async () => {
    let n = 0;
    const f = fakeClient(c => {
      if (op(c, 'insert').length) return n++ === 0 ? timeoutError : { data: { ...(op(c, 'insert')[0][1] as object), version: 1 }, error: null };
      return { data: null, error: null };
    });
    const api = createRadarApi(() => f.client);
    await expect(api.saveEntity('places', { title: 'Pizza', categories: ['a'] }, undefined, identity)).rejects.toMatchObject({ kind: 'timeout' });
    await api.saveEntity('places', { categories: ['a'], title: 'Pizza' }, undefined, identity);
    await api.saveEntity('places', { title: 'Pizza', categories: ['a'] }, undefined, identity);
    const ids = f.calls.filter(c => op(c, 'insert').length).map(c => (op(c, 'insert')[0][1] as any).id);
    expect(ids).toHaveLength(3);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('keeps id when reconcile read also fails, drops it after definitive error', async () => {
    let mode: 'down' | 'reject' | 'ok' = 'down';
    const f = fakeClient(c => {
      if (mode === 'down') return timeoutError;
      if (mode === 'reject') return { data: null, error: { code: '23514', message: 'check' }, status: 400 };
      return { data: { ...(op(c, 'insert')[0][1] as object), version: 1 }, error: null };
    });
    const api = createRadarApi(() => f.client);
    const ids = () => f.calls.filter(c => op(c, 'insert').length).map(c => (op(c, 'insert')[0][1] as any).id);
    await expect(api.saveEntity('special_dates', { title: 'D', day: 15, month: 1 }, undefined, identity)).rejects.toMatchObject({ kind: 'timeout' });
    mode = 'reject';
    await expect(api.saveEntity('special_dates', { title: 'D', day: 15, month: 1 }, undefined, identity)).rejects.toMatchObject({ kind: 'validation' });
    mode = 'ok';
    await api.saveEntity('special_dates', { title: 'D', day: 15, month: 1 }, undefined, identity);
    expect(ids()[1]).toBe(ids()[0]);
    expect(ids()[2]).not.toBe(ids()[0]);
  });

  it('does not share pending ids across users or tables', async () => {
    const f = fakeClient(() => timeoutError);
    const api = createRadarApi(() => f.client);
    await api.saveEntity('places', { title: 'X' }, undefined, identity).catch(() => {});
    await api.saveEntity('places', { title: 'X' }, undefined, { userId: P, groupId: G }).catch(() => {});
    await api.saveEntity('special_dates', { title: 'X' }, undefined, identity).catch(() => {});
    const ids = f.calls.filter(c => op(c, 'insert').length).map(c => (op(c, 'insert')[0][1] as any).id);
    expect(new Set(ids).size).toBe(3);
  });

  it('does not report success when timeout and row absent', async () => {
    const f = fakeClient(c => (op(c, 'insert').length ? timeoutError : { data: null, error: null }));
    await expect(createRadarApi(() => f.client).saveEntity('places', { title: 'X' }, undefined, identity)).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('does not report success when insert returns no row', async () => {
    const f = fakeClient(() => ({ data: null, error: null }));
    await expect(createRadarApi(() => f.client).saveEntity('places', { title: 'X' }, undefined, identity)).rejects.toBeInstanceOf(RadarApiError);
  });

  it('never writes server-owned event fields but still selects them', async () => {
    const f = fakeClient(c => ({ data: { ...(op(c, 'insert')[0][1] as object), version: 1 }, error: null }));
    await createRadarApi(() => f.client).saveEntity('events', { title: 'X', completed_by: P, completed_at: 'x', previous_status: 'Ideia' }, undefined, identity);
    const payload = op(f.calls[0], 'insert')[0][1] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['author_id', 'group_id', 'id', 'title']);
    const columns = String(op(f.calls[0], 'select')[0][1]).split(',');
    expect(columns).toEqual(expect.arrayContaining(['completed_by', 'completed_at', 'previous_status']));
  });

  it('mutable field contract matches the DB agreement', () => {
    expect(MUTABLE_FIELDS.events).not.toEqual(expect.arrayContaining(['completed_by']));
    for (const f of ['completed_at', 'previous_status', 'author_id', 'group_id', 'version', 'legacy_id']) expect(MUTABLE_FIELDS.events).not.toContain(f);
    expect(MUTABLE_FIELDS.shopping_items).not.toContain('event_id');
    expect(MUTABLE_FIELDS.event_comments).toEqual(['text']);
    for (const t of Object.values(MUTABLE_FIELDS)) for (const f of ['id', 'group_id', 'author_id', 'owner_id', 'version', 'created_at', 'updated_at']) expect(t).not.toContain(f);
  });
});

describe('saveEntity update', () => {
  const original = { id: ID, group_id: G, version: 3, created_at: '', updated_at: '' } as Versioned;

  it('sends only mutable fields with id/version/group filters', async () => {
    const f = fakeClient(() => ({ data: { id: ID, version: 4 }, error: null }));
    await createRadarApi(() => f.client).saveEntity('shopping_items', { name: 'Arroz', bought: true, author_id: P, group_id: OTHER, version: 99, legacy_id: 7, event_id: null }, original, identity);
    const c = f.calls[0];
    expect(op(c, 'update')[0][1]).toEqual({ name: 'Arroz', bought: true });
    expect(eqs(c)).toEqual({ id: ID, version: 3, group_id: G });
  });

  it('selects and releases the same reminder without copying its author', async () => {
    const f = fakeClient(() => ({ data: { id: ID, version: 4 }, error: null }));
    const api = createRadarApi(() => f.client);
    await api.saveEntity('shopping_items', { trip_event_id: OTHER, author_id: P, event_id: OTHER }, original, identity);
    expect(op(f.calls[0], 'update')[0][1]).toEqual({ trip_event_id: OTHER });
    expect(eqs(f.calls[0])).toEqual({ id: ID, version: 3, group_id: G });
    expect(op(f.calls[0], 'insert')).toEqual([]);
    await api.saveEntity('shopping_items', { trip_event_id: null }, original, identity);
    expect(op(f.calls[1], 'update')[0][1]).toEqual({ trip_event_id: null });
    expect(String(op(f.calls[1], 'select')[0][1])).toContain('trip_event_id');
  });

  it('adds owner filter for gifts and never moves comments between events', async () => {
    const f = fakeClient(() => ({ data: { id: ID, version: 4 }, error: null }));
    const api = createRadarApi(() => f.client);
    await api.saveEntity('gifts', { idea: 'Y' }, original, identity);
    expect(eqs(f.calls[0])).toMatchObject({ owner_id: U });
    await api.saveEntity('event_comments', { text: 'oi', event_id: OTHER }, original, identity);
    expect(op(f.calls[1], 'update')[0][1]).toEqual({ text: 'oi' });
    expect(MUTABLE_FIELDS.gifts).not.toContain('owner_id');
  });

  it('throws ConflictError keeping the draft when version moved', async () => {
    const f = fakeClient(c => (op(c, 'update').length ? { data: null, error: null } : { data: { id: ID, group_id: G, version: 4, text: 'outro' }, error: null }));
    const draft = { text: 'meu rascunho' };
    const err = await createRadarApi(() => f.client).saveEntity('event_comments', draft, original, identity).catch(e => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.draft).toEqual(draft);
    expect(err.reason).toBe('changed');
  });

  it('reports deleted conflict', async () => {
    const f = fakeClient(() => ({ data: null, error: null }));
    await expect(createRadarApi(() => f.client).saveEntity('places', { title: 'x' }, original, identity)).rejects.toMatchObject({ reason: 'deleted' });
  });

  it('reconciles timeout only when version+1 and fields match', async () => {
    const at = (row: object) => fakeClient(c => (op(c, 'update').length ? timeoutError : { data: { id: ID, group_id: G, ...row }, error: null }));
    const ok = at({ version: 4, title: 'Novo', time: '19:30:00' });
    await expect(createRadarApi(() => ok.client).saveEntity('events', { title: 'Novo', time: '19:30' }, original, identity)).resolves.toBeUndefined();
    const other = at({ version: 4, title: 'Outro' });
    await expect(createRadarApi(() => other.client).saveEntity('events', { title: 'Novo' }, original, identity)).rejects.toBeInstanceOf(ConflictError);
    const jumped = at({ version: 5, title: 'Novo' });
    await expect(createRadarApi(() => jumped.client).saveEntity('events', { title: 'Novo' }, original, identity)).rejects.toBeInstanceOf(ConflictError);
    const notApplied = at({ version: 3, title: 'Velho' });
    await expect(createRadarApi(() => notApplied.client).saveEntity('events', { title: 'Novo' }, original, identity)).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('serialization failure 40001 re-reads and never claims success', async () => {
    const f = fakeClient(c => (op(c, 'update').length ? { data: null, error: { code: '40001', message: 'could not serialize' }, status: 409 } : { data: { id: ID, group_id: G, version: 3, title: 'Velho' }, error: null }));
    await expect(createRadarApi(() => f.client).saveEntity('places', { title: 'Novo' }, original, identity)).rejects.toMatchObject({ kind: 'conflict', code: '40001' });
    expect(f.calls).toHaveLength(2);
  });

  it('refuses to update a record of another group', async () => {
    const f = fakeClient(() => ({ data: null, error: null }));
    await expect(createRadarApi(() => f.client).saveEntity('places', { title: 'x' }, { ...original, group_id: OTHER }, identity)).rejects.toMatchObject({ kind: 'permission' });
    expect(f.calls).toHaveLength(0);
  });
});

describe('deleteEntity', () => {
  const original = { id: ID, group_id: G, version: 2, created_at: '', updated_at: '' } as Versioned;
  it('filters by version/group/owner and succeeds on one row', async () => {
    const f = fakeClient(() => ({ data: [{ id: ID }], error: null }));
    await createRadarApi(() => f.client).deleteEntity('gifts', original, identity);
    expect(eqs(f.calls[0])).toEqual({ id: ID, version: 2, group_id: G, owner_id: U });
  });
  it('reconciles: gone is success, newer version is conflict, same version is permission', async () => {
    const at = (row: unknown) => fakeClient(c => (op(c, 'delete').length ? timeoutError : { data: row, error: null }));
    await expect(createRadarApi(() => at(null).client).deleteEntity('places', original, identity)).resolves.toBeUndefined();
    await expect(createRadarApi(() => at({ id: ID, version: 3 }).client).deleteEntity('places', original, identity)).rejects.toBeInstanceOf(ConflictError);
    const denied = fakeClient(c => (op(c, 'delete').length ? { data: [], error: null } : { data: { id: ID, version: 2 }, error: null }));
    await expect(createRadarApi(() => denied.client).deleteEntity('places', original, identity)).rejects.toMatchObject({ kind: 'permission' });
  });
});

describe('interest / seen', () => {
  it('upserts own row with ignoreDuplicates and verifies when nothing returned', async () => {
    const f = fakeClient(c => (op(c, 'upsert').length ? { data: [], error: null } : { data: [{ user_id: U }], error: null }));
    await createRadarApi(() => f.client).setInterest(ID, true, identity);
    const [, row, opts] = op(f.calls[0], 'upsert')[0];
    expect(row).toEqual({ group_id: G, event_id: ID, user_id: U });
    expect(opts).toMatchObject({ onConflict: 'event_id,user_id', ignoreDuplicates: true });
    expect(eqs(f.calls[1])).toEqual({ group_id: G, event_id: ID, user_id: U });
  });
  it('fails when row still not visible (RLS denial)', async () => {
    const f = fakeClient(() => ({ data: [], error: null }));
    await expect(createRadarApi(() => f.client).markSeen(ID, identity)).rejects.toMatchObject({ kind: 'permission' });
  });
  it('removes only own interest', async () => {
    const f = fakeClient(() => ({ data: [{ group_id: G, user_id: U }], error: null }));
    await createRadarApi(() => f.client).setInterest(ID, false, identity);
    expect(op(f.calls[0], 'delete')).toHaveLength(1);
    expect(eqs(f.calls[0])).toEqual({ group_id: G, event_id: ID, user_id: U });
  });
});

describe('subscribeChanges', () => {
  it('listens to shared tables only, filtered by group, reports status and cleans up', () => {
    vi.useFakeTimers();
    const f = fakeClient(() => ({ data: null, error: null }));
    const onChange = vi.fn();
    const onStatus = vi.fn();
    const stop = createRadarApi(() => f.client).subscribeChanges(G, onChange, onStatus);
    const ch = f.channels[0] as any;
    const tables = ch.ons.map((o: any[]) => o[1].table);
    expect(tables).not.toContain('gifts');
    expect(tables).toContain('events');
    const specs = ch.ons.map((o: any[]) => o[1]);
    expect(specs.filter((o: any) => o.event !== 'DELETE').every((o: any) => o.filter === `group_id=eq.${G}`)).toBe(true);
    expect(specs.filter((o: any) => o.event === 'DELETE').every((o: any) => o.filter === undefined)).toBe(true);
    expect(new Set(specs.filter((o: any) => o.event === 'DELETE').map((o: any) => o.table))).toEqual(new Set(tables));
    expect(specs.some((o: any) => o.event === '*')).toBe(false);
    ch.cb('SUBSCRIBED');
    ch.cb('CHANNEL_ERROR');
    expect(onStatus.mock.calls.map(c => c[0])).toEqual(['subscribed', 'error']);
    ch.ons[0][2](); ch.ons[1][2]();
    vi.advanceTimersByTime(300);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    ch.ons[0][2]();
    vi.advanceTimersByTime(300);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(f.removed).toHaveLength(1);
    vi.useRealTimers();
  });
  it('rejects non-uuid group id (filter injection)', () => {
    const f = fakeClient(() => ({ data: null, error: null }));
    expect(() => createRadarApi(() => f.client).subscribeChanges(`${G},x=eq.1`, () => {})).toThrow(RadarApiError);
  });
});

describe('readAvatar', () => {
  const profile = { user_id: U, group_id: G, display_name: 'A', avatar_path: `${G}/${U}/a.png`, updated_at: '' };
  const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], { type: 'text/html' });
  it('downloads private object and returns object URL with sniffed type', async () => {
    const spy = vi.spyOn(URL, 'createObjectURL').mockImplementation((b: Blob | MediaSource) => `blob:${(b as Blob).type}`);
    const f = fakeClient(() => ({ data: png, error: null }));
    expect(await createRadarApi(() => f.client).readAvatar(profile)).toBe('blob:image/png');
    expect(f.calls).toHaveLength(0);
    spy.mockRestore();
  });
  it('returns null for foreign prefix, traversal or unsafe content', async () => {
    const f = fakeClient(() => ({ data: new Blob(['<svg onload=alert(1)>'], { type: 'image/svg+xml' }), error: null }));
    const api = createRadarApi(() => f.client);
    expect(await api.readAvatar({ ...profile, avatar_path: `${G}/${P}/a.png` })).toBeNull();
    expect(await api.readAvatar({ ...profile, avatar_path: `${G}/${U}/../x.png` })).toBeNull();
    expect(await api.readAvatar({ ...profile, avatar_path: null })).toBeNull();
    expect(await api.readAvatar(profile)).toBeNull();
    expect(isSafeAvatarPath(`${G}/${U}/sub/a.png`, G, U)).toBe(false);
    expect(await sniffImageType(png)).toBe('image/png');
  });
});

describe('sanitizeError', () => {
  it('never forwards server text, maps kinds', () => {
    const e = sanitizeError({ message: 'duplicate key (email)=(a@b.com) https://abcd.supabase.co', details: 'x', code: '23505' }, 409);
    expect(e.message).not.toMatch(/a@b|supabase|duplicate/);
    expect(sanitizeError({ message: 'JWT expired', code: 'PGRST301' }, 401).kind).toBe('auth');
    expect(sanitizeError({ message: 'denied', code: '42501' }, 403).kind).toBe('permission');
    expect(sanitizeError({ message: 'TypeError: Failed to fetch' }, 0).kind).toBe('network');
  });
});
