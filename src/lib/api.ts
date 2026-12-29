import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { supabase, configurationError } from './supabase';
import type { EntityName, Profile, Snapshot, Versioned } from './types';

export const PAGE_SIZE = 1000;
export const MAX_ROWS_PER_TABLE = 20_000;
export const SNAPSHOT_DEADLINE_MS = 45_000;
export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 1024 * 1024;

export interface Identity { userId: string; groupId: string; }

export type ApiErrorKind =
  | 'config' | 'auth' | 'permission' | 'network' | 'timeout' | 'conflict' | 'not_found'
  | 'membership' | 'limit' | 'validation' | 'inconsistent' | 'server';

const MESSAGES: Record<ApiErrorKind, string> = {
  config: 'O app não está configurado para o servidor.',
  auth: 'Sua sessão expirou. Entre de novo.',
  permission: 'Você não tem permissão para esta ação.',
  network: 'Sem conexão com o servidor. Nada foi confirmado; tente de novo.',
  timeout: 'O servidor demorou para responder. Não foi possível confirmar a alteração; tente de novo.',
  conflict: 'Este registro foi alterado ou excluído em outro aparelho. Seu rascunho foi mantido.',
  not_found: 'Registro não encontrado.',
  membership: 'Sua conta não está vinculada a exatamente um casal.',
  limit: 'Há registros demais para carregar com segurança.',
  validation: 'Dados inválidos.',
  inconsistent: 'Os dados mudaram durante o carregamento. Tente de novo.',
  server: 'O servidor recusou a operação.',
};

export class RadarApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly code?: string;
  constructor(kind: ApiErrorKind, message: string = MESSAGES[kind], code?: string) {
    super(message);
    this.name = 'RadarApiError';
    this.kind = kind;
    this.code = code;
  }
}

export class ConflictError extends RadarApiError {
  readonly draft: Record<string, unknown> | undefined;
  readonly current: Record<string, unknown> | null;
  readonly reason: 'changed' | 'deleted';
  constructor(reason: 'changed' | 'deleted', draft: Record<string, unknown> | undefined, current: Record<string, unknown> | null) {
    super('conflict', reason === 'deleted'
      ? 'Este registro foi excluído em outro aparelho. Seu rascunho foi mantido.'
      : MESSAGES.conflict);
    this.name = 'ConflictError';
    this.reason = reason;
    this.draft = draft ? { ...draft } : undefined;
    this.current = current;
  }
}

interface PgError { message?: string; code?: string; status?: number; name?: string; details?: string; }

function isTransportFailure(error: PgError | null | undefined, status?: number): boolean {
  if (!error) return false;
  if (status === 0 || status === 408 || status === 502 || status === 503 || status === 504) return true;
  const text = `${error.name ?? ''} ${error.message ?? ''}`;
  return /AbortError|TimeoutError|timed? ?out|Failed to fetch|NetworkError|fetch failed|Load failed/i.test(text);
}

// Serialization failure: the transaction was rolled back, so re-read before deciding.
function needsReconcile(error: PgError | null | undefined, status?: number): boolean {
  return isTransportFailure(error, status) || error?.code === '40001';
}

function isTimeout(error: PgError | null | undefined): boolean {
  return /AbortError|TimeoutError|timed? ?out/i.test(`${error?.name ?? ''} ${error?.message ?? ''}`);
}

// Never forwards server message/details/hint: they can contain row values, SQL or URLs.
export function sanitizeError(error: unknown, status?: number): RadarApiError {
  if (error instanceof RadarApiError) return error;
  const e = (error ?? {}) as PgError;
  const code = typeof e.code === 'string' && /^[A-Z0-9]{2,10}$/.test(e.code) ? e.code : undefined;
  const httpStatus = status ?? e.status;
  if (isTransportFailure(e, httpStatus)) return new RadarApiError(isTimeout(e) ? 'timeout' : 'network', undefined, code);
  if (httpStatus === 401 || code === 'PGRST301' || code === 'PGRST302') return new RadarApiError('auth', undefined, code);
  if (httpStatus === 403 || code === '42501') return new RadarApiError('permission', undefined, code);
  if (code === '40001') return new RadarApiError('conflict', 'Outra alteração aconteceu ao mesmo tempo. Nada foi salvo; tente de novo.', code);
  if (code === '23514' || code === '22P02' || code === '23502' || code === '22001' || code === '23503') {
    return new RadarApiError('validation', undefined, code);
  }
  return new RadarApiError('server', undefined, code);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new RadarApiError('validation', `Identificador inválido: ${label}.`);
  }
}

function assertIdentity(identity: Identity): void {
  assertUuid(identity?.userId, 'usuário');
  assertUuid(identity?.groupId, 'grupo');
}

const VERSIONED = ['id', 'group_id', 'version', 'created_at', 'updated_at'];

export const MUTABLE_FIELDS: Record<EntityName, readonly string[]> = {
  places: ['title', 'type', 'description', 'categories', 'cuisine', 'vegan', 'address', 'lat', 'lng', 'cost', 'cost_kind'],
  events: ['place_id', 'title', 'expected_for', 'kind', 'category', 'art', 'description', 'destination', 'status',
    'date', 'time', 'cost', 'cost_kind', 'person_costs', 'niche', 'has_list', 'purchase_mode', 'archived'],
  shopping_items: ['name', 'qty', 'note', 'category', 'bought', 'trip_event_id'],
  event_comments: ['text'],
  gifts: ['recipient', 'idea', 'occasion', 'url', 'note'],
  special_dates: ['title', 'day', 'month', 'start_year'],
};

// Insert-only: items/comments stay attached to their event; legacy_id is set once by the private import.
const CREATE_ONLY_FIELDS: Record<EntityName, readonly string[]> = {
  places: ['legacy_id'], events: ['legacy_id'], shopping_items: ['legacy_id', 'event_id'],
  event_comments: ['event_id'], gifts: [], special_dates: [],
};

// Server-owned (set by DB triggers on status change): read, never written by the client.
const READ_ONLY_FIELDS: Record<EntityName, readonly string[]> = {
  places: [], events: ['previous_status', 'completed_at', 'completed_by'], shopping_items: [],
  event_comments: [], gifts: [], special_dates: [],
};

const OWNER_FIELD: Record<EntityName, 'author_id' | 'owner_id'> = {
  places: 'author_id', events: 'author_id', shopping_items: 'author_id',
  event_comments: 'author_id', gifts: 'owner_id', special_dates: 'author_id',
};

function columnsOf(table: EntityName): string {
  return [...VERSIONED, OWNER_FIELD[table], ...CREATE_ONLY_FIELDS[table], ...MUTABLE_FIELDS[table], ...READ_ONLY_FIELDS[table]]
    .filter((c, i, all) => all.indexOf(c) === i).join(',');
}

const ENTITY_TABLES = Object.keys(MUTABLE_FIELDS) as EntityName[];
const SHARED_REALTIME_TABLES = ['profiles', 'places', 'events', 'interests', 'place_seen', 'shopping_items', 'event_comments', 'special_dates'] as const;

function pick(values: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (Object.prototype.hasOwnProperty.call(values, f) && values[f] !== undefined) out[f] = values[f];
  return out;
}

function normalize(field: string, value: unknown): unknown {
  if (value === undefined) return null;
  if (field === 'time' && typeof value === 'string') return value.slice(0, 5);
  return value;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  const ka = Object.keys(a as object).filter(k => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b as object).filter(k => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every(k => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function matchesPayload(row: Record<string, unknown>, payload: Record<string, unknown>): boolean {
  return Object.keys(payload).every(k => deepEqual(normalize(k, row[k]), normalize(k, payload[k])));
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter(k => obj[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

type Row = Record<string, unknown>;
type Builder = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function randomId(): string {
  return crypto.randomUUID();
}

export function createRadarApi(getClient: () => SupabaseClient | null) {
  // Ids of creates whose outcome is unknown, keyed by content: the UI rebuilds the values object on retry.
  // Cleared on confirmation or definitive failure so later identical creates get a fresh id.
  const pendingIds = new Map<string, string>();

  function client(): SupabaseClient {
    const c = getClient();
    if (!c) throw new RadarApiError('config', configurationError ?? MESSAGES.config);
    return c;
  }

  async function run<T>(query: PromiseLike<{ data: T; error: PgError | null; status?: number; count?: number | null }>) {
    let result: { data: T; error: PgError | null; status?: number; count?: number | null };
    try {
      result = await query;
    } catch (error) {
      throw sanitizeError(error);
    }
    return result;
  }

  async function must<T>(query: PromiseLike<{ data: T; error: PgError | null; status?: number; count?: number | null }>) {
    const result = await run(query);
    if (result.error) throw sanitizeError(result.error, result.status);
    return result;
  }

  async function fetchAll(table: string, columns: string, order: string[], filters: Record<string, string>, signal: AbortSignal): Promise<Row[]> {
    const rows: Row[] = [];
    let expected: number | null = null;
    for (;;) {
      if (rows.length >= MAX_ROWS_PER_TABLE) throw new RadarApiError('limit');
      let q: Builder = client().from(table).select(columns, rows.length === 0 ? { count: 'exact' } : undefined);
      for (const [col, val] of Object.entries(filters)) q = q.eq(col, val);
      for (const col of order) q = q.order(col, { ascending: true });
      q = q.range(rows.length, rows.length + PAGE_SIZE - 1).abortSignal(signal);
      const { data, count } = await must<Row[] | null>(q);
      if (rows.length === 0) {
        if (typeof count !== 'number') throw new RadarApiError('inconsistent');
        if (count > MAX_ROWS_PER_TABLE) throw new RadarApiError('limit');
        expected = count;
      }
      const page = data ?? [];
      rows.push(...page);
      if (rows.length === expected) return rows;
      // Server max-rows may be below PAGE_SIZE, so an empty page (not a short one) ends the loop.
      if (page.length === 0 || rows.length > (expected ?? 0)) throw new RadarApiError('inconsistent');
    }
  }

  function assertScoped(rows: Row[], groupId: string, extra?: [string, string]): void {
    for (const row of rows) {
      if (row.group_id !== groupId || (extra && row[extra[0]] !== extra[1])) throw new RadarApiError('inconsistent');
    }
  }

  async function getGroupId(userId: string, signal: AbortSignal): Promise<string> {
    const { data } = await must<Row[] | null>(
      client().from('group_members').select('group_id,user_id').eq('user_id', userId).limit(2).abortSignal(signal),
    );
    const rows = data ?? [];
    if (rows.length !== 1 || rows[0].user_id !== userId) throw new RadarApiError('membership');
    assertUuid(rows[0].group_id, 'grupo');
    return rows[0].group_id;
  }

  async function loadSnapshot(userId: string): Promise<Snapshot> {
    assertUuid(userId, 'usuário');
    const signal = AbortSignal.timeout(SNAPSHOT_DEADLINE_MS);
    const groupId = await getGroupId(userId, signal);
    const byGroup = { group_id: groupId };
    const groupQuery = must<Row | null>(
      client().from('groups').select('id,name').eq('id', groupId).abortSignal(signal).single(),
    );
    const [group, profiles, places, events, interests, seen, items, comments, gifts, dates] = await Promise.all([
      groupQuery.then(r => r.data),
      fetchAll('profiles', 'user_id,group_id,display_name,avatar_path,updated_at', ['user_id'], byGroup, signal),
      fetchAll('places', columnsOf('places'), ['id'], byGroup, signal),
      fetchAll('events', columnsOf('events'), ['id'], byGroup, signal),
      fetchAll('interests', 'group_id,event_id,user_id,created_at', ['event_id', 'user_id'], byGroup, signal),
      fetchAll('place_seen', 'group_id,place_id,user_id,created_at', ['place_id', 'user_id'], byGroup, signal),
      fetchAll('shopping_items', columnsOf('shopping_items'), ['id'], byGroup, signal),
      fetchAll('event_comments', columnsOf('event_comments'), ['id'], byGroup, signal),
      fetchAll('gifts', columnsOf('gifts'), ['id'], { group_id: groupId, owner_id: userId }, signal),
      fetchAll('special_dates', columnsOf('special_dates'), ['id'], byGroup, signal),
    ]);
    if (!group || group.id !== groupId) throw new RadarApiError('membership');
    for (const list of [profiles, places, events, interests, seen, items, comments, dates]) assertScoped(list, groupId);
    assertScoped(gifts, groupId, ['owner_id', userId]);
    return { group, profiles, places, events, interests, seen, items, comments, gifts, dates } as unknown as Snapshot;
  }

  async function fetchById(table: EntityName, id: string, identity: Identity): Promise<Row | null> {
    let q: Builder = client().from(table).select(columnsOf(table)).eq('id', id).eq('group_id', identity.groupId);
    if (table === 'gifts') q = q.eq('owner_id', identity.userId);
    const { data } = await must<Row | null>(q.maybeSingle());
    return data;
  }

  function buildCreate(table: EntityName, values: Record<string, unknown>, identity: Identity, id: string): Row {
    const payload: Row = pick(values, [...MUTABLE_FIELDS[table], ...CREATE_ONLY_FIELDS[table]]);
    payload.id = id;
    payload.group_id = identity.groupId;
    payload[OWNER_FIELD[table]] = identity.userId;
    return payload;
  }

  async function createEntity(table: EntityName, values: Record<string, unknown>, identity: Identity): Promise<void> {
    const signature = `${identity.userId}|${identity.groupId}|${table}|${canonical(buildCreate(table, values, identity, ''))}`;
    const id = pendingIds.get(signature) ?? randomId();
    pendingIds.set(signature, id);
    const settle = (error?: RadarApiError): void => {
      pendingIds.delete(signature);
      if (error) throw error;
    };
    const payload = buildCreate(table, values, identity, id);
    const result = await run<Row | null>(client().from(table).insert(payload).select(columnsOf(table)).single())
      .catch((error: unknown) => ({ data: null, error: error as PgError, status: undefined }));
    if (!result.error) {
      return settle(!result.data || result.data.id !== id ? new RadarApiError('server') : undefined);
    }
    const ambiguous = isTransportFailure(result.error, result.status);
    if (!ambiguous && result.error.code !== '23505') return settle(sanitizeError(result.error, result.status));
    let existing: Row | null;
    try {
      existing = await fetchById(table, id, identity);
    } catch {
      throw sanitizeError(result.error, result.status);
    }
    if (existing && Number(existing.version) === 1 && matchesPayload(existing, payload)) return settle();
    if (existing) return settle(new ConflictError('changed', values, existing));
    if (ambiguous) throw sanitizeError(result.error, result.status);
    settle(sanitizeError(result.error, result.status));
  }

  async function updateEntity(table: EntityName, values: Record<string, unknown>, original: Versioned, identity: Identity): Promise<void> {
    if (original.group_id !== identity.groupId) throw new RadarApiError('permission');
    assertUuid(original.id, 'registro');
    const payload = pick(values, MUTABLE_FIELDS[table]);
    if (Object.keys(payload).length === 0) throw new RadarApiError('validation', 'Nada para salvar.');
    let q: Builder = client().from(table).update(payload)
      .eq('id', original.id).eq('version', original.version).eq('group_id', identity.groupId);
    if (table === 'gifts') q = q.eq('owner_id', identity.userId);
    const result = await run<Row | null>(q.select(columnsOf(table)).maybeSingle());
    if (!result.error && result.data) return;
    if (result.error && !needsReconcile(result.error, result.status)) throw sanitizeError(result.error, result.status);
    let current: Row | null;
    try {
      current = await fetchById(table, original.id, identity);
    } catch {
      throw result.error ? sanitizeError(result.error, result.status) : new RadarApiError('network');
    }
    if (!current) throw new ConflictError('deleted', values, null);
    const version = Number(current.version);
    if (version === original.version + 1 && matchesPayload(current, payload)) return;
    if (version === original.version) {
      throw result.error ? sanitizeError(result.error, result.status) : new RadarApiError('permission');
    }
    throw new ConflictError('changed', values, current);
  }

  async function saveEntity(table: EntityName, values: Record<string, unknown>, original: Versioned | undefined, identity: Identity): Promise<void> {
    if (!ENTITY_TABLES.includes(table)) throw new RadarApiError('validation', 'Tabela inválida.');
    if (!values || typeof values !== 'object') throw new RadarApiError('validation');
    assertIdentity(identity);
    if (original) await updateEntity(table, values, original, identity);
    else await createEntity(table, values, identity);
  }

  async function deleteEntity(table: EntityName, original: Versioned, identity: Identity): Promise<void> {
    if (!ENTITY_TABLES.includes(table)) throw new RadarApiError('validation', 'Tabela inválida.');
    assertIdentity(identity);
    assertUuid(original?.id, 'registro');
    if (original.group_id !== identity.groupId) throw new RadarApiError('permission');
    let q: Builder = client().from(table).delete()
      .eq('id', original.id).eq('version', original.version).eq('group_id', identity.groupId);
    if (table === 'gifts') q = q.eq('owner_id', identity.userId);
    const result = await run<Row[] | null>(q.select('id'));
    if (!result.error && result.data?.length === 1) return;
    if (result.error && !needsReconcile(result.error, result.status)) throw sanitizeError(result.error, result.status);
    let current: Row | null;
    try {
      current = await fetchById(table, original.id, identity);
    } catch {
      throw result.error ? sanitizeError(result.error, result.status) : new RadarApiError('network');
    }
    if (!current) return;
    if (Number(current.version) !== original.version) throw new ConflictError('changed', undefined, current);
    throw result.error ? sanitizeError(result.error, result.status) : new RadarApiError('permission');
  }

  async function toggleOwnRow(table: 'interests' | 'place_seen', key: 'event_id' | 'place_id', targetId: string, present: boolean, identity: Identity): Promise<void> {
    assertIdentity(identity);
    assertUuid(targetId, 'registro');
    const row = { group_id: identity.groupId, [key]: targetId, user_id: identity.userId };
    const filter = (q: Builder) => q.eq('group_id', identity.groupId).eq(key, targetId).eq('user_id', identity.userId);
    const result = present
      ? await run<Row[] | null>(client().from(table)
        .upsert(row, { onConflict: `${key},user_id`, ignoreDuplicates: true }).select('group_id,user_id'))
      : await run<Row[] | null>(filter(client().from(table).delete()).select('group_id,user_id'));
    if (result.error && !isTransportFailure(result.error, result.status)) throw sanitizeError(result.error, result.status);
    const rows = result.data ?? [];
    if (!result.error && rows.length === 1) {
      if (rows[0].user_id !== identity.userId || rows[0].group_id !== identity.groupId) throw new RadarApiError('inconsistent');
      return;
    }
    // Zero returned rows is ambiguous (already in desired state vs. RLS denial), so verify the final state.
    let check: { data: Row[] | null };
    try {
      check = await must<Row[] | null>(filter(client().from(table).select('user_id')).limit(1));
    } catch {
      throw result.error ? sanitizeError(result.error, result.status) : new RadarApiError('network');
    }
    if ((check.data?.length ?? 0) === (present ? 1 : 0)) return;
    throw result.error ? sanitizeError(result.error, result.status) : new RadarApiError('permission');
  }

  function setInterest(eventId: string, interested: boolean, identity: Identity): Promise<void> {
    return toggleOwnRow('interests', 'event_id', eventId, interested, identity);
  }

  function markSeen(placeId: string, identity: Identity): Promise<void> {
    return toggleOwnRow('place_seen', 'place_id', placeId, true, identity);
  }

  function subscribeChanges(
    groupId: string,
    onChange: () => void,
    onStatus?: (status: 'subscribed' | 'error' | 'closed') => void,
  ): () => void {
    assertUuid(groupId, 'grupo');
    const c = client();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const notify = () => {
      if (!active) return;
      clearTimeout(timer);
      timer = setTimeout(() => { if (active) onChange(); }, 250);
    };
    let channel: RealtimeChannel = c.channel(`radar-${groupId}`);
    for (const table of SHARED_REALTIME_TABLES) {
      for (const event of ['INSERT', 'UPDATE'] as const) {
        channel = channel.on('postgres_changes' as never, { event, schema: 'public', table, filter: `group_id=eq.${groupId}` }, notify);
      }
      // Realtime cannot filter DELETE; payload is ignored and only triggers a scoped refetch.
      channel = channel.on('postgres_changes' as never, { event: 'DELETE', schema: 'public', table }, notify);
    }
    channel.subscribe(status => {
      if (!active) return;
      if (status === 'SUBSCRIBED') onStatus?.('subscribed');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') onStatus?.('error');
      else if (status === 'CLOSED') onStatus?.('closed');
    });
    return () => {
      active = false;
      clearTimeout(timer);
      void c.removeChannel(channel);
    };
  }

  async function readAvatar(profile: Profile): Promise<string | null> {
    const path = profile?.avatar_path;
    if (!path) return null;
    if (!isSafeAvatarPath(path, profile.group_id, profile.user_id)) return null;
    const { data, error } = await run<Blob | null>(client().storage.from(AVATAR_BUCKET).download(path) as never);
    if (error) throw sanitizeError(error);
    if (!data || data.size === 0 || data.size > AVATAR_MAX_BYTES) return null;
    const type = await sniffImageType(data);
    if (!type) return null;
    return URL.createObjectURL(new Blob([data], { type }));
  }

  return { loadSnapshot, saveEntity, deleteEntity, setInterest, markSeen, subscribeChanges, readAvatar };
}

export function isSafeAvatarPath(path: string, groupId: string, userId: string): boolean {
  if (!UUID_RE.test(groupId) || !UUID_RE.test(userId)) return false;
  const prefix = `${groupId}/${userId}/`;
  if (!path.startsWith(prefix)) return false;
  const name = path.slice(prefix.length);
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name) && !name.includes('..');
}

// Type comes from bytes, not upload metadata, so a partner-uploaded SVG/HTML can never become an object URL.
export async function sniffImageType(blob: Blob): Promise<'image/jpeg' | 'image/png' | 'image/webp' | null> {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export function watchRefreshTriggers(onRefresh: () => void): () => void {
  const onVisible = () => { if (document.visibilityState === 'visible') onRefresh(); };
  window.addEventListener('focus', onRefresh);
  window.addEventListener('online', onRefresh);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('focus', onRefresh);
    window.removeEventListener('online', onRefresh);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

const api = createRadarApi(() => supabase);
export const { loadSnapshot, saveEntity, deleteEntity, setInterest, markSeen, subscribeChanges, readAvatar } = api;
