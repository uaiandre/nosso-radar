'use strict';
/*
 * Fixtures and in-memory mock backend for tests/browser-ux.cjs (copied from the app's
 * tests/fixtures-browser.cjs and extended for the UX update: shopping_items.trip_event_id,
 * events.niche limits and an opt-in synthetic UX seed).
 * Everything here is synthetic: no real accounts, places, gifts, backups or avatars.
 * The mock imitates the Supabase wire protocols (GoTrue, PostgREST, Realtime/Phoenix)
 * just enough for the browser smoke test. Its access rules are a simplified emulation
 * written for these tests: they are NOT equivalent to the real RLS policies.
 */

const zlib = require('node:zlib');

const SUPABASE_ORIGIN = 'https://radar-test.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_radarSyntheticOnly123';
const FIXED_NOW = '2026-12-28T12:00:00-03:00';

const IDS = {
  groupCouple: '11111111-1111-4111-8111-111111111111',
  groupOther: '22222222-2222-4222-8222-222222222222',
  userA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  userC: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  placeOther: '33333333-3333-4333-8333-333333333333',
  giftOfB: '44444444-4444-4444-8444-444444444444',
  giftOfC: '55555555-5555-4555-8555-555555555555',
  // UX seed (opt-in, MockBackend({ seed: 'ux' })).
  uxPlaceMultiuso: '66666666-0001-4666-8666-666666666601',
  uxPlaceHospedagem: '66666666-0002-4666-8666-666666666602',
  uxPlaceParque: '66666666-0003-4666-8666-666666666603',
  uxPlaceCafe: '66666666-0004-4666-8666-666666666604',
  uxPlaceLegacy: '66666666-0005-4666-8666-666666666605',
  uxTrip: '77777777-0001-4777-8777-777777777701',
  uxTripDone: '77777777-0002-4777-8777-777777777702',
  uxPasseio: '77777777-0003-4777-8777-777777777703',
  uxMulti: '77777777-0004-4777-8777-777777777704',
  uxReminderA: '88888888-0001-4888-8888-888888888801',
  uxReminderB: '88888888-0002-4888-8888-888888888802',
  uxReminderB2: '88888888-0003-4888-8888-888888888803',
  uxReminderCasa: '88888888-0004-4888-8888-888888888804',
  uxTripOnlyItem: '88888888-0005-4888-8888-888888888805',
  uxStalled: '88888888-0006-4888-8888-888888888806',
  uxCommentMulti: '99999999-0001-4999-8999-999999999901',
  giftOfBUx: '44444444-0001-4444-8444-444444444401',
};

const USERS = {
  a: { id: IDS.userA, email: 'pessoa-a@example.test', password: 'senha-sintetica-A-123', name: 'Pessoa A', group: IDS.groupCouple },
  b: { id: IDS.userB, email: 'pessoa-b@example.test', password: 'senha-sintetica-B-123', name: 'Pessoa B', group: IDS.groupCouple },
  c: { id: IDS.userC, email: 'outro-casal@example.test', password: 'senha-sintetica-C-123', name: 'Outra Pessoa', group: IDS.groupOther },
};

const TEXT = {
  otherGroupPlace: 'Lugar do outro casal (sintético)',
  giftOfB: 'Presente secreto da Pessoa B (sintético)',
  giftOfC: 'Presente do outro casal (sintético)',
};

const UX = {
  placeMultiuso: 'Centro Multiuso Sintético',
  placeHospedagem: 'Pousada Sintética do Teste',
  placeParque: 'Parque Sintético das Árvores',
  placeCafe: 'Café Sintético da Esquina',
  placeLegacy: 'Restaurante legado sintético 9050',
  trip: 'Ida ao mercado sintética',
  tripDone: 'Ida ao mercado sintética antiga',
  passeio: 'Passeio sintético sem lista',
  multi: 'Dia sintético com várias atividades',
  multiComment: 'Comentário sintético que precisa continuar',
  reminderA: 'Arroz sintético',
  reminderB: 'Feijão sintético',
  reminderB2: 'Café em pó sintético',
  reminderCasa: 'Lâmpada sintética',
  tripOnlyItem: 'Item sintético só desta ida',
  stalled: 'Molho sintético de ida encerrada',
  recipientB: 'Destinatário secreto da B (sintético)',
  giftOfBUx: 'Ideia secreta da B para a nova UX (sintético)',
  preservedNicheKey: 'nota_preservada',
  preservedNicheValue: 'valor sintético que não pode sumir',
};

const VERSIONED = ['id', 'group_id', 'version', 'created_at', 'updated_at'];
const COLUMNS = {
  groups: ['id', 'name'],
  group_members: ['group_id', 'user_id'],
  profiles: ['user_id', 'group_id', 'display_name', 'avatar_path', 'updated_at'],
  places: [...VERSIONED, 'author_id', 'legacy_id', 'title', 'type', 'description', 'categories', 'cuisine', 'vegan', 'address', 'lat', 'lng', 'cost', 'cost_kind'],
  events: [...VERSIONED, 'author_id', 'legacy_id', 'place_id', 'title', 'expected_for', 'kind', 'category', 'art', 'description', 'destination', 'status',
    'previous_status', 'date', 'time', 'cost', 'cost_kind', 'person_costs', 'niche', 'has_list', 'purchase_mode', 'archived', 'completed_at', 'completed_by'],
  interests: ['group_id', 'event_id', 'user_id', 'created_at'],
  place_seen: ['group_id', 'place_id', 'user_id', 'created_at'],
  shopping_items: [...VERSIONED, 'author_id', 'event_id', 'trip_event_id', 'legacy_id', 'name', 'qty', 'note', 'category', 'bought'],
  event_comments: [...VERSIONED, 'event_id', 'author_id', 'text'],
  gifts: [...VERSIONED, 'owner_id', 'recipient', 'idea', 'occasion', 'url', 'note'],
  special_dates: [...VERSIONED, 'author_id', 'title', 'day', 'month', 'start_year'],
};
const OWNER = { places: 'author_id', events: 'author_id', shopping_items: 'author_id', event_comments: 'author_id', gifts: 'owner_id', special_dates: 'author_id', interests: 'user_id', place_seen: 'user_id' };
const VERSIONED_TABLES = ['places', 'events', 'shopping_items', 'event_comments', 'gifts', 'special_dates'];
const IMMUTABLE = ['id', 'group_id', 'version', 'created_at', 'updated_at', 'author_id', 'owner_id', 'legacy_id', 'user_id'];
const DEFAULTS = {
  places: { legacy_id: null, type: 'outro', description: '', categories: [], cuisine: '', vegan: 'unknown', address: '', lat: null, lng: null, cost: null, cost_kind: 'person' },
  events: { legacy_id: null, place_id: null, expected_for: null, kind: 'outro', category: 'Outro', art: 'spark', description: '', destination: '', status: 'Ideia',
    previous_status: null, date: null, time: null, cost: null, cost_kind: 'person', person_costs: null, niche: {}, has_list: false, purchase_mode: 'juntos',
    archived: false, completed_at: null, completed_by: null },
  shopping_items: { legacy_id: null, event_id: null, trip_event_id: null, qty: '', note: '', category: 'outros', bought: false },
  event_comments: {},
  gifts: { occasion: '', url: '', note: '' },
  special_dates: { start_year: null },
};

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}
// Unsigned synthetic token: only the mock reads it. Never valid for a real project.
function syntheticJwt(user, nowSec) {
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, role: 'authenticated', aud: 'authenticated', email: user.email, iat: nowSec, exp: nowSec + 3600 * 24 * 365, synthetic: true })}.c3ludGhldGljLW5vdC1zaWduZWQ`;
}
function subFromJwt(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).sub; } catch { return null; }
}

function seedRows(nowIso) {
  const stamp = { version: 1, created_at: nowIso, updated_at: nowIso };
  return {
    groups: [{ id: IDS.groupCouple, name: 'Casal sintético' }, { id: IDS.groupOther, name: 'Outro casal sintético' }],
    group_members: Object.values(USERS).map((u) => ({ group_id: u.group, user_id: u.id })),
    profiles: Object.values(USERS).map((u) => ({ user_id: u.id, group_id: u.group, display_name: u.name, avatar_path: null, updated_at: nowIso })),
    places: [{ ...DEFAULTS.places, ...stamp, id: IDS.placeOther, group_id: IDS.groupOther, author_id: IDS.userC, title: TEXT.otherGroupPlace }],
    events: [], interests: [], place_seen: [], shopping_items: [], event_comments: [], special_dates: [],
    gifts: [
      { ...DEFAULTS.gifts, ...stamp, id: IDS.giftOfB, group_id: IDS.groupCouple, owner_id: IDS.userB, recipient: 'Pessoa A', idea: TEXT.giftOfB },
      { ...DEFAULTS.gifts, ...stamp, id: IDS.giftOfC, group_id: IDS.groupOther, owner_id: IDS.userC, recipient: 'Alguém', idea: TEXT.giftOfC },
    ],
  };
}

// Opt-in synthetic data for the UX scenarios. Two Mercado reminders by B prove that selecting/releasing
// keeps the requester; one closed trip (Fizemos) keeps a single active trip so the picker preselects it.
function seedUx(db, nowIso) {
  const stamp = { version: 1, created_at: nowIso, updated_at: nowIso };
  const place = (id, author, title, type, categories, lat, lng, extra = {}) => ({ ...DEFAULTS.places, ...stamp, id, group_id: IDS.groupCouple, author_id: author,
    title, type, categories, lat, lng, description: 'Descrição sintética.', ...extra });
  db.places.push(
    place(IDS.uxPlaceMultiuso, IDS.userA, UX.placeMultiuso, 'multiuso', ['Shopping', 'Day use'], -23.561, -46.656),
    place(IDS.uxPlaceHospedagem, IDS.userB, UX.placeHospedagem, 'hospedagem', ['Pousada'], -23.02, -45.55),
    place(IDS.uxPlaceParque, IDS.userB, UX.placeParque, 'parque', ['Trilha'], -23.587, -46.657),
    place(IDS.uxPlaceCafe, IDS.userA, UX.placeCafe, 'cafe', ['Café'], null, null),
    place(IDS.uxPlaceLegacy, IDS.userB, UX.placeLegacy, 'restaurante', ['Almoço'], -23.55, -46.64,
      { legacy_id: 9050, cuisine: 'japonesa', vegan: 'yes', cost: 80, cost_kind: 'total', address: 'Endereço sintético 9050' }),
  );
  const event = (id, author, title, kind, extra = {}) => ({ ...DEFAULTS.events, ...stamp, id, group_id: IDS.groupCouple, author_id: author, title, kind, ...extra });
  db.events.push(
    event(IDS.uxTrip, IDS.userA, UX.trip, 'mercado', { category: 'Passear', art: 'compras', has_list: true, status: 'Combinado', date: '2027-01-05' }),
    event(IDS.uxTripDone, IDS.userB, UX.tripDone, 'mercado', { category: 'Passear', art: 'compras', has_list: true, status: 'Fizemos', previous_status: 'Combinado',
      completed_at: nowIso, completed_by: IDS.userB }),
    event(IDS.uxPasseio, IDS.userB, UX.passeio, 'passeio', { category: 'Passear', art: 'park', status: 'Ideia' }),
    event(IDS.uxMulti, IDS.userA, UX.multi, 'passeio', { category: 'Passear', art: 'park', status: 'Combinado', place_id: IDS.uxPlaceParque,
      niche: { activity: 'Trilha curta sintética', [UX.preservedNicheKey]: UX.preservedNicheValue } }),
  );
  db.interests.push({ group_id: IDS.groupCouple, event_id: IDS.uxMulti, user_id: IDS.userB, created_at: nowIso });
  db.event_comments.push({ ...stamp, id: IDS.uxCommentMulti, group_id: IDS.groupCouple, event_id: IDS.uxMulti, author_id: IDS.userB, text: UX.multiComment });
  const item = (id, author, name, category, extra = {}) => ({ ...DEFAULTS.shopping_items, ...stamp, id, group_id: IDS.groupCouple, author_id: author, name, category, ...extra });
  db.shopping_items.push(
    item(IDS.uxReminderA, IDS.userA, UX.reminderA, 'mercado', { qty: '1 kg' }),
    item(IDS.uxReminderB, IDS.userB, UX.reminderB, 'mercado', { qty: '2', note: 'Nota sintética' }),
    item(IDS.uxReminderB2, IDS.userB, UX.reminderB2, 'mercado'),
    item(IDS.uxReminderCasa, IDS.userB, UX.reminderCasa, 'casa'),
    item(IDS.uxTripOnlyItem, IDS.userA, UX.tripOnlyItem, 'mercado', { event_id: IDS.uxTrip }),
    item(IDS.uxStalled, IDS.userB, UX.stalled, 'mercado', { trip_event_id: IDS.uxTripDone }),
  );
  db.gifts.push({ ...DEFAULTS.gifts, ...stamp, id: IDS.giftOfBUx, group_id: IDS.groupCouple, owner_id: IDS.userB, recipient: UX.recipientB, idea: UX.giftOfBUx });
}

// Legacy (prototype) backup format. 'André'/'Laura' are the fixed author labels of that format
// (src/lib/legacy.ts LEGACY_AUTHORS), mapped by hand in the UI to the synthetic profiles Pessoa A/B.
const LEGACY_ID_RANGE = [9001, 9099];
const LEGACY = {
  titles: {
    9001: 'Lugar legado sintético 9001',
    9002: 'Lugar legado sintético 9002',
    9003: 'Lugar legado sintético 9003',
    9004: 'Lugar legado sintético 9004',
    9005: 'Lugar legado sintético 9005',
  },
  editedTitle: 'Lugar legado sintético 9001 editado no app',
  otherDeviceTitle: 'Lugar sintético 9004 vindo de outro aparelho',
  place(id, author, extra = {}) {
    return { id, title: LEGACY.titles[id], type: 'parque', description: 'Descrição sintética de backup antigo.', categories: ['sintético'],
      cost: null, costKind: 'person', address: '', lat: null, lng: null, author, seenBy: [], ...extra };
  },
  backup(places) {
    return JSON.stringify({ app: 'nosso-radar', schema: 1, savedAt: FIXED_NOW, data: { places, plans: [], items: [], nextId: Math.max(...places.map((p) => p.id)) + 1 } });
  },
};
LEGACY.files = {
  first: LEGACY.backup([LEGACY.place(9001, 'André'), LEGACY.place(9002, 'Laura', { lat: -10.5, lng: -40.25 })]),
  again: LEGACY.backup([LEGACY.place(9001, 'André'), LEGACY.place(9002, 'Laura', { lat: -10.5, lng: -40.25 }), LEGACY.place(9003, 'André')]),
  shifting: LEGACY.backup([LEGACY.place(9003, 'André'), LEGACY.place(9004, 'Laura'), LEGACY.place(9005, 'André')]),
};

// In-memory synthetic images for the profile photo preview; never real photos.
function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function syntheticPng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) {
      const o = row + 1 + x * 4;
      raw[o] = Math.round((255 * x) / Math.max(1, width - 1)); raw[o + 1] = Math.round((255 * y) / Math.max(1, height - 1)); raw[o + 2] = 160; raw[o + 3] = 255;
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}
const AVATAR = {
  png: syntheticPng(32, 24),
  svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#a0c"/></svg>', 'utf8'),
};

const EVENT_STATUSES = ['Ideia', 'Combinado', 'Fizemos'];
const NICHE_MAX_KEYS = 12;
const NICHE_MAX_VALUE = 300;
const PROFILE_CLIENT_COLUMNS = ['display_name'];
// Postgres btrim() without arguments trims only spaces; char_length counts characters.
const btrimLength = (s) => [...s.replace(/^ +| +$/g, '')].length;

const RESERVED_PARAMS = new Set(['select', 'order', 'offset', 'limit', 'on_conflict', 'columns']);

class MockBackend {
  constructor({ origin = SUPABASE_ORIGIN, key = PUBLISHABLE_KEY, now = FIXED_NOW, seed = null } = {}) {
    this.origin = new URL(origin).origin;
    this.host = new URL(origin).host;
    this.key = key;
    this.nowMs = Date.parse(now);
    this.tick = 0;
    this.db = seedRows(new Date(this.nowMs).toISOString());
    if (seed === 'ux') seedUx(this.db, new Date(this.nowMs).toISOString());
    this.writes = [];
    this.failNext = null;
    this.injectedFailures = [];
    this.tripReleases = [];
    this.revoked = new Set();
    this.log = [];
    this.violations = [];
    this.statusChanges = [];
    this.badKeys = [];
    this.storageHits = [];
    this.functionsHits = [];
    this.profileUpdates = [];
    this.eventTransitions = [];
    this.rpcHits = [];
    this.rpcCalls = [];
    this.external = [];
    this.sockets = new Set();
    this.realtime = { joins: 0, accepted: 0, rejected: [], pushes: 0, heartbeats: 0 };
  }

  stamp() { return new Date(this.nowMs + (++this.tick) * 1000).toISOString(); }

  groupOf(uid) {
    if (!uid || this.revoked.has(uid)) return null;
    const m = this.db.group_members.find((r) => r.user_id === uid);
    return m ? m.group_id : null;
  }

  visible(table, row, uid) {
    if (!uid || this.revoked.has(uid)) return false;
    if (table === 'group_members') return row.user_id === uid;
    const gid = this.groupOf(uid);
    if (!gid) return false;
    if (table === 'groups') return row.id === gid;
    if (row.group_id !== gid) return false;
    if (table === 'gifts') return row.owner_id === uid;
    return true;
  }

  rows(table) { return this.db[table]; }
  find(table, pred) { return (this.db[table] || []).filter(pred); }

  violation(kind, detail) { this.violations.push({ kind, detail }); }

  // ---------- HTTP entry ----------
  async handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const headers = await req.allHeaders();
    const entry = { method, path: url.pathname, query: url.search.slice(0, 300) };
    this.log.push(entry);
    const cors = {
      'access-control-allow-origin': headers.origin || '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
      'access-control-expose-headers': 'content-range,content-profile,x-supabase-api-version',
      'x-synthetic-mock': 'nosso-radar-browser-smoke',
    };
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const apikey = headers.apikey || '';
    if (apikey !== this.key) this.badKeys.push(entry.path);
    const auth = headers.authorization || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const uid = bearer && bearer !== this.key ? subFromJwt(bearer) : null;
    let res;
    try {
      if (url.pathname.startsWith('/auth/v1/')) res = this.authRoute(url, method, req.postData(), uid);
      else if (url.pathname.startsWith('/rest/v1/rpc/')) res = this.rpcRoute(url, method, req.postData(), uid);
      else if (url.pathname.startsWith('/rest/v1/')) res = this.restRoute(url, method, headers, req.postData(), uid);
      else if (url.pathname.startsWith('/storage/v1/')) { this.storageHits.push(url.pathname); res = { status: 404, body: { message: 'not found (synthetic mock, no storage)' } }; }
      else if (url.pathname.startsWith('/functions/v1/')) { this.functionsHits.push(url.pathname); res = { status: 404, body: { error: 'not_mocked', message: 'synthetic mock has no Edge Functions' } }; }
      else res = { status: 404, body: { message: 'unknown synthetic route' } };
    } catch (e) {
      res = { status: 500, body: { message: 'synthetic mock error' } };
      this.violation('mock-exception', String(e && e.stack || e));
    }
    entry.status = res.status;
    const outHeaders = { ...cors, 'content-type': 'application/json; charset=utf-8', ...(res.headers || {}) };
    if (res.status === 204) return route.fulfill({ status: 204, headers: outHeaders });
    return route.fulfill({ status: res.status, headers: outHeaders, body: res.body === undefined ? '' : JSON.stringify(res.body) });
  }

  // ---------- GoTrue ----------
  userJson(u) {
    const at = new Date(this.nowMs - 86400000).toISOString();
    return { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: at, phone: '', confirmed_at: at, last_sign_in_at: at,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, identities: [], created_at: at, updated_at: at, is_anonymous: false };
  }
  session(u) {
    const nowSec = Math.floor(Date.now() / 1000);
    return { access_token: syntheticJwt(u, nowSec), token_type: 'bearer', expires_in: 3600 * 24 * 365, expires_at: nowSec + 3600 * 24 * 365,
      refresh_token: `synthetic-refresh-${u.id}`, user: this.userJson(u) };
  }
  authRoute(url, method, body, uid) {
    const p = url.pathname.slice('/auth/v1'.length);
    const json = (() => { try { return JSON.parse(body || '{}'); } catch { return {}; } })();
    if (p === '/token' && method === 'POST') {
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const u = Object.values(USERS).find((x) => x.email === String(json.email || '').toLowerCase() && x.password === json.password);
        if (!u) return { status: 400, body: { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' } };
        return { status: 200, body: this.session(u) };
      }
      if (grant === 'refresh_token') {
        const u = Object.values(USERS).find((x) => `synthetic-refresh-${x.id}` === json.refresh_token);
        if (!u) return { status: 400, body: { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } };
        return { status: 200, body: this.session(u) };
      }
    }
    if (p === '/user' && method === 'GET') {
      const u = Object.values(USERS).find((x) => x.id === uid);
      return u ? { status: 200, body: this.userJson(u) } : { status: 401, body: { code: 'bad_jwt', msg: 'invalid JWT' } };
    }
    if (p === '/logout' && method === 'POST') return { status: 204 };
    if (p === '/recover' && method === 'POST') return { status: 200, body: {} };
    return { status: 404, body: { msg: 'auth route not mocked' } };
  }

  // ---------- PostgREST ----------
  restRoute(url, method, headers, body, uid) {
    const table = decodeURIComponent(url.pathname.slice('/rest/v1/'.length));
    if (!COLUMNS[table]) return { status: 404, body: { code: '42P01', message: 'relation does not exist' } };
    const accept = headers.accept || '';
    const prefer = headers.prefer || '';
    const wantObject = accept.includes('application/vnd.pgrst.object+json');
    const select = url.searchParams.get('select');
    const cols = select && select !== '*' ? select.split(',').map((c) => c.trim()).filter(Boolean) : COLUMNS[table];
    const unknown = cols.filter((c) => !COLUMNS[table].includes(c));
    if (unknown.length) return { status: 400, body: { code: '42703', message: `column does not exist (${unknown.join(',')})` } };
    const filters = [];
    for (const [k, v] of url.searchParams) {
      if (RESERVED_PARAMS.has(k)) continue;
      const m = /^(eq|neq|is)\.(.*)$/s.exec(v);
      if (!m || !COLUMNS[table].includes(k)) return { status: 400, body: { code: 'PGRST100', message: 'unsupported filter in synthetic mock' } };
      filters.push([k, m[1], m[2]]);
    }
    const match = (row) => filters.every(([k, op, val]) => {
      const cell = row[k];
      if (op === 'is') return val === 'null' ? cell === null || cell === undefined : String(cell) === val;
      const same = cell !== null && cell !== undefined && String(cell) === val;
      return op === 'eq' ? same : !same;
    });
    const project = (row) => Object.fromEntries(cols.map((c) => [c, row[c] === undefined ? null : row[c]]));
    const finish = (list, status = 200, extra = {}) => {
      if (wantObject) {
        if (list.length !== 1) return { status: 406, body: { code: 'PGRST116', details: `The result contains ${list.length} rows`, message: 'JSON object requested, multiple (or no) rows returned' } };
        return { status, body: project(list[0]), headers: extra };
      }
      if (/return=minimal/.test(prefer)) return { status: 204, headers: extra };
      return { status, body: list.map(project), headers: extra };
    };

    if (method === 'GET' || method === 'HEAD') {
      let list = this.rows(table).filter((r) => this.visible(table, r, uid) && match(r));
      const order = url.searchParams.get('order');
      if (order) {
        const keys = order.split(',').map((o) => { const [c, dir] = o.split('.'); return [c, dir === 'desc' ? -1 : 1]; });
        list = [...list].sort((x, y) => { for (const [c, d] of keys) { const a = String(x[c] ?? ''), b = String(y[c] ?? ''); if (a < b) return -d; if (a > b) return d; } return 0; });
      }
      const total = list.length;
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : Infinity;
      list = list.slice(offset, offset + limit);
      const range = list.length ? `${offset}-${offset + list.length - 1}/${/count=exact/.test(prefer) ? total : '*'}` : `*/${/count=exact/.test(prefer) ? total : '*'}`;
      return finish(list, 200, { 'content-range': range });
    }

    if (table === 'profiles' && method === 'PATCH') return this.patchProfile(body, uid, match, finish);
    // One-shot synthetic server rejection, to exercise the UI error path.
    if (this.failNext && this.failNext.table === table && this.failNext.method === method) {
      const f = this.failNext; this.failNext = null;
      this.injectedFailures.push({ table, method, code: f.code });
      return { status: f.status, body: { code: f.code, message: 'synthetic injected failure', details: null, hint: null } };
    }

    if (!VERSIONED_TABLES.includes(table) && !['interests', 'place_seen'].includes(table)) {
      this.violation('write-readonly-table', `${method} ${table}`);
      return { status: 403, body: { code: '42501', message: 'permission denied' } };
    }
    const gid = this.groupOf(uid);
    if (!gid) return { status: 403, body: { code: '42501', message: 'permission denied' } };

    if (method === 'POST') {
      const payload = JSON.parse(body || '{}');
      const inputs = Array.isArray(payload) ? payload : [payload];
      this.writes.push({ method, table, rows: inputs.length, keys: [...new Set(inputs.flatMap((i) => Object.keys(i)))].sort(), ids: inputs.map((i) => i.id ?? null) });
      for (const input of inputs) {
        const problem = this.ruleProblem(table, null, input, gid);
        if (problem) return problem;
      }
      const created = [];
      for (const input of inputs) {
        const extra = Object.keys(input).filter((k) => !COLUMNS[table].includes(k));
        if (extra.length) return { status: 400, body: { code: 'PGRST204', message: 'unknown column in payload' } };
        if (input.group_id !== gid || input[OWNER[table]] !== uid) {
          this.violation('insert-outside-scope', `${table}`);
          return { status: 403, body: { code: '42501', message: 'new row violates row-level security policy' } };
        }
        if (table === 'interests' || table === 'place_seen') {
          const key = table === 'interests' ? 'event_id' : 'place_id';
          const target = this.rows(table === 'interests' ? 'events' : 'places').find((r) => r.id === input[key] && r.group_id === gid);
          if (!target) return { status: 409, body: { code: '23503', message: 'foreign key violation' } };
          const exists = this.rows(table).some((r) => r[key] === input[key] && r.user_id === uid);
          if (exists) { if (/ignore-duplicates/.test(prefer)) continue; return { status: 409, body: { code: '23505', message: 'duplicate key' } }; }
          const row = { group_id: gid, [key]: input[key], user_id: uid, created_at: this.stamp() };
          this.rows(table).push(row); created.push(row);
          continue;
        }
        if (this.rows(table).some((r) => r.id === input.id)) return { status: 409, body: { code: '23505', message: 'duplicate key' } };
        if (table === 'events' && input.status && input.status !== 'Ideia') this.violation('event-created-not-ideia', input.status);
        const at = this.stamp();
        const row = { ...DEFAULTS[table], ...input, version: 1, created_at: at, updated_at: at };
        if (table === 'events') {
          // private.tg_events_status (INSERT): previous_status never comes from the client.
          row.previous_status = null;
          row.completed_at = row.status === 'Fizemos' ? at : null;
          row.completed_by = row.status === 'Fizemos' ? uid : null;
        }
        this.rows(table).push(row); created.push(row);
      }
      this.broadcast(table, 'INSERT', gid);
      return finish(created, 201);
    }

    if (method === 'PATCH') {
      const patch = JSON.parse(body || '{}');
      const bad = Object.keys(patch).filter((k) => IMMUTABLE.includes(k) || !COLUMNS[table].includes(k));
      if (bad.length) { this.violation('update-immutable', `${table}:${bad.join(',')}`); return { status: 403, body: { code: '42501', message: 'permission denied' } }; }
      if (table === 'events' && 'status' in patch && !EVENT_STATUSES.includes(patch.status)) return { status: 400, body: { code: '23514', message: 'new row violates check constraint (synthetic mock)' } };
      const targets = this.rows(table).filter((r) => this.visible(table, r, uid) && match(r));
      this.writes.push({ method, table, keys: Object.keys(patch).sort(), ids: targets.map((r) => r.id), patch: table === 'shopping_items' || table === 'events' ? patch : undefined });
      for (const r of targets) {
        const problem = this.ruleProblem(table, r, patch, gid);
        if (problem) return problem;
      }
      const at = this.stamp();
      for (const r of targets) {
        if (table === 'events' && 'status' in patch && patch.status !== r.status) this.statusChanges.push({ id: r.id, from: r.status, to: patch.status });
        const old = { ...r };
        Object.assign(r, patch, { version: r.version + 1, updated_at: at });
        if (table === 'events') this.eventStatusTrigger(old, r, uid, at, Object.keys(patch));
      }
      if (targets.length) this.broadcast(table, 'UPDATE', gid);
      return finish(targets, 200);
    }

    if (method === 'DELETE') {
      const targets = this.rows(table).filter((r) => this.visible(table, r, uid) && match(r));
      this.writes.push({ method, table, keys: [], ids: targets.map((r) => r.id) });
      this.db[table] = this.rows(table).filter((r) => !targets.includes(r));
      if (table === 'events') {
        const ids = new Set(targets.map((r) => r.id));
        for (const t of ['shopping_items', 'event_comments', 'interests']) this.db[t] = this.db[t].filter((r) => !ids.has(r.event_id));
        // Assumed contract: trip_event_id FK ON DELETE SET NULL releases the selection; the reminder survives.
        // The UPDATE fired by the FK goes through the row triggers, so version/updated_at move like any update.
        const released = this.db.shopping_items.filter((r) => r.trip_event_id && ids.has(r.trip_event_id));
        for (const r of released) {
          Object.assign(r, { trip_event_id: null, version: r.version + 1, updated_at: this.stamp() });
          this.tripReleases.push({ item: r.id, event: [...ids].find(() => true), author_id: r.author_id });
        }
        if (released.length) this.broadcast('shopping_items', 'UPDATE', gid);
      }
      if (table === 'places') {
        const ids = new Set(targets.map((r) => r.id));
        this.db.place_seen = this.db.place_seen.filter((r) => !ids.has(r.place_id));
      }
      if (targets.length) this.broadcast(table, 'DELETE', gid);
      return finish(targets, 200);
    }
    return { status: 405, body: { message: 'method not mocked' } };
  }

  // Assumed constraints of the additive UX migration (not real SQL): trip_event_id must point to an event of the
  // same group with kind mercado, only on a loose Mercado reminder (event_id null); niche keeps ≤12 string keys ≤300 chars.
  ruleProblem(table, old, patch, gid) {
    const row = { ...(old || DEFAULTS[table] || {}), ...patch };
    if (table === 'shopping_items' && row.trip_event_id) {
      const trip = this.db.events.find((e) => e.id === row.trip_event_id);
      if (!trip || trip.group_id !== gid) {
        this.violation('trip-event-fk', String(row.trip_event_id));
        return { status: 409, body: { code: '23503', message: 'insert or update violates foreign key constraint (synthetic mock)' } };
      }
      if (trip.kind !== 'mercado' || row.event_id !== null || row.category !== 'mercado') {
        this.violation('trip-event-rule', JSON.stringify({ kind: trip.kind, event_id: row.event_id, category: row.category }));
        return { status: 400, body: { code: '23514', message: 'trip_event_id requires a loose Mercado reminder and a Mercado event (synthetic mock)' } };
      }
    }
    if (table === 'events' && 'niche' in patch) {
      const n = patch.niche;
      const bad = !n || typeof n !== 'object' || Array.isArray(n) || Object.keys(n).length > NICHE_MAX_KEYS
        || Object.values(n).some((v) => typeof v !== 'string' || [...v].length > NICHE_MAX_VALUE);
      if (bad) {
        this.violation('niche-check', JSON.stringify(n).slice(0, 200));
        return { status: 400, body: { code: '23514', message: 'events_niche_check (synthetic mock)' } };
      }
    }
    return null;
  }

  // Mirrors private.tg_events_status (UPDATE): previous_status/completed_* always keep the old value,
  // whatever the client sent; only a transition into Fizemos records them. Reopening keeps the last completion.
  eventStatusTrigger(old, row, uid, at, sentKeys) {
    row.previous_status = old.previous_status;
    row.completed_at = old.completed_at;
    row.completed_by = old.completed_by;
    if (row.status === 'Fizemos' && old.status !== 'Fizemos') {
      row.previous_status = old.status;
      row.completed_at = at;
      row.completed_by = uid;
    }
    const ignored = sentKeys.filter((k) => ['previous_status', 'completed_at', 'completed_by'].includes(k));
    if (old.status !== row.status || ignored.length) {
      this.eventTransitions.push({ id: row.id, from: old.status, to: row.status, previous_status: row.previous_status, completed_at: row.completed_at, completed_by: row.completed_by, ignoredClientKeys: ignored });
    }
  }

  // Mirrors the profiles grant + RLS: column grant only on display_name (checked before RLS, 42501),
  // profiles_update_own (other rows are simply not matched), CHECK btrim length 1..60 (23514),
  // tg_profiles_guard refreshes updated_at. avatar_path is only writable by the Edge Function (service_role).
  patchProfile(body, uid, match, finish) {
    let patch;
    try { patch = JSON.parse(body || '{}'); } catch { patch = null; }
    const keys = patch && typeof patch === 'object' && !Array.isArray(patch) ? Object.keys(patch) : [];
    const record = { uid, keys, status: 0, code: null, targets: [] };
    this.profileUpdates.push(record);
    const fail = (status, code, message) => { record.status = status; record.code = code; return { status, body: { code, message, details: null, hint: null } }; };
    if (!uid) return fail(401, '42501', 'permission denied for table profiles');
    if (!keys.length) return fail(400, 'PGRST102', 'Empty or invalid json (synthetic mock)');
    const forbidden = keys.filter((k) => !PROFILE_CLIENT_COLUMNS.includes(k));
    if (forbidden.length) {
      this.violation('profile-update-column', forbidden.join(','));
      return fail(403, '42501', 'permission denied for table profiles');
    }
    const gid = this.groupOf(uid);
    const reachable = this.rows('profiles').filter((r) => this.visible('profiles', r, uid) && match(r));
    if (reachable.some((r) => r.user_id !== uid)) this.violation('profile-update-other', 'filter reached a partner profile');
    const targets = reachable.filter((r) => r.user_id === uid && r.group_id === gid);
    record.targets = targets.map((r) => r.user_id);
    const value = patch.display_name;
    if (value === null) return fail(400, '23502', 'null value in column "display_name" violates not-null constraint');
    if (typeof value !== 'string' || (targets.length && (btrimLength(value) < 1 || btrimLength(value) > 60))) {
      return fail(400, '23514', 'new row for relation "profiles" violates check constraint');
    }
    const at = this.stamp();
    for (const r of targets) Object.assign(r, { display_name: value, updated_at: at });
    if (targets.length) this.broadcast('profiles', 'UPDATE', gid);
    const res = finish(targets, 200);
    record.status = res.status;
    return res;
  }

  // ---------- RPC ----------
  rpcRoute(url, method, body, uid) {
    const fn = decodeURIComponent(url.pathname.slice('/rest/v1/rpc/'.length));
    this.rpcHits.push(fn);
    if (fn !== 'import_legacy_places' || method !== 'POST') return { status: 404, body: { code: 'PGRST202', message: 'function not found in synthetic mock' } };
    let args;
    try { args = JSON.parse(body || '{}'); } catch { args = null; }
    const record = { fn, status: 0, code: null, memberOfGroup: false, groupMatches: false, batchSize: null, legacyIds: null, authors: null, imported: null, skipped: null };
    this.rpcCalls.push(record);
    const fail = (status, code, message) => { record.status = status; record.code = code; return { status, body: { code, message, details: null, hint: null } }; };
    const result = this.importLegacyPlaces(args, uid, record, fail);
    if (!record.status) record.status = result.status;
    return result;
  }

  // Mirrors supabase/migrations/*_import_legacy_places.sql: all-or-nothing, never updates existing rows;
  // an identical legacy_id counts as skipped, a divergent one aborts the whole batch with 23505.
  importLegacyPlaces(args, uid, record, fail) {
    if (!uid) return fail(401, '42501', 'not_authenticated');
    const gid = this.groupOf(uid);
    record.memberOfGroup = !!gid;
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).sort().join(',') !== 'p_group_id,p_places') {
      return fail(404, 'PGRST202', 'Could not find the function with these parameters (synthetic mock)');
    }
    record.groupMatches = !!gid && args.p_group_id === gid;
    if (!record.groupMatches) return fail(403, '42501', 'forbidden: grupo não pertence ao usuário');
    const list = args.p_places;
    if (!Array.isArray(list) || list.length > 1000) return fail(400, '22023', 'invalid_payload: p_places precisa ser array com 0 a 1000 lugares');
    record.batchSize = list.length;
    if (new Set(list.map((e) => JSON.stringify(e && e.legacy_id))).size !== list.length) return fail(400, '22023', 'invalid_payload: legacy_id repetido no lote');
    const REQUIRED = ['legacy_id', 'author_id', 'title', 'type', 'description', 'categories', 'cuisine', 'vegan', 'address', 'lat', 'lng', 'cost', 'cost_kind'];
    const STRINGS = ['author_id', 'title', 'type', 'description', 'cuisine', 'vegan', 'address', 'cost_kind'];
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const members = new Set(this.db.group_members.filter((m) => m.group_id === gid).map((m) => m.user_id));
    const cents = (v) => (v === null ? null : Math.round(v * 100) / 100);
    const inserts = [];
    let skipped = 0;
    for (const [i, el] of list.entries()) {
      const n = i + 1;
      if (!el || typeof el !== 'object' || Array.isArray(el)) return fail(400, '22023', `invalid_payload[${n}]: item precisa ser objeto`);
      if (Object.keys(el).some((k) => !REQUIRED.includes(k) && k !== 'id')) return fail(400, '22023', `invalid_payload[${n}]: campo desconhecido`);
      if (REQUIRED.some((k) => !(k in el))) return fail(400, '22023', `invalid_payload[${n}]: campo obrigatório`);
      if (STRINGS.some((k) => typeof el[k] !== 'string')) return fail(400, '22023', `invalid_payload[${n}]: campo precisa ser texto`);
      if (['lat', 'lng', 'cost'].some((k) => el[k] !== null && typeof el[k] !== 'number')) return fail(400, '22023', `invalid_payload[${n}]: número ou null`);
      if (!Number.isInteger(el.legacy_id) || el.legacy_id < 1 || el.legacy_id > 2147483647) return fail(400, '22023', `invalid_payload[${n}]: legacy_id precisa ser inteiro positivo`);
      if (!Array.isArray(el.categories) || el.categories.some((c) => typeof c !== 'string')) return fail(400, '22023', `invalid_payload[${n}]: categories precisa ser lista de textos`);
      if ('id' in el && (typeof el.id !== 'string' || !UUID.test(el.id))) return fail(400, '22023', `invalid_payload[${n}]: id precisa ser UUID`);
      if (!UUID.test(el.author_id) || !members.has(el.author_id)) return fail(400, '22023', `invalid_payload[${n}]: author_id não é membro do grupo`);
      const existing = this.db.places.find((p) => p.group_id === gid && p.legacy_id === el.legacy_id);
      if (existing) {
        const same = existing.author_id === el.author_id && existing.title === el.title && existing.type === el.type && existing.description === el.description
          && JSON.stringify(existing.categories) === JSON.stringify(el.categories) && existing.cuisine === el.cuisine && existing.vegan === el.vegan
          && existing.address === el.address && existing.lat === el.lat && existing.lng === el.lng && cents(existing.cost) === cents(el.cost)
          && existing.cost_kind === el.cost_kind && (!('id' in el) || existing.id === el.id);
        if (same) { skipped++; continue; }
        return fail(409, '23505', `legacy_conflict[${n}]: legacy_id já existe com conteúdo diferente`);
      }
      inserts.push(el);
    }
    record.legacyIds = list.map((e) => e.legacy_id).filter((v) => v >= LEGACY_ID_RANGE[0] && v <= LEGACY_ID_RANGE[1]);
    if (record.legacyIds.length !== list.length) record.legacyIds = `não sintético (${list.length})`;
    record.authors = { A: list.filter((e) => e.author_id === IDS.userA).length, B: list.filter((e) => e.author_id === IDS.userB).length };
    for (const el of inserts) {
      const at = this.stamp();
      this.db.places.push({ ...DEFAULTS.places, id: el.id || crypto.randomUUID(), group_id: gid, author_id: el.author_id, legacy_id: el.legacy_id, title: el.title,
        type: el.type, description: el.description, categories: [...el.categories], cuisine: el.cuisine, vegan: el.vegan, address: el.address,
        lat: el.lat, lng: el.lng, cost: cents(el.cost), cost_kind: el.cost_kind, version: 1, created_at: at, updated_at: at });
    }
    record.imported = inserts.length;
    record.skipped = skipped;
    if (inserts.length) this.broadcast('places', 'INSERT', gid);
    return { status: 200, body: { imported: inserts.length, skipped } };
  }

  // Simulates another device changing the shared group, followed by the usual Realtime signal.
  externalInsertPlace({ legacyId, title, authorId, gid = IDS.groupCouple }) {
    const at = this.stamp();
    this.db.places.push({ ...DEFAULTS.places, id: crypto.randomUUID(), group_id: gid, author_id: authorId, legacy_id: legacyId, title, version: 1, created_at: at, updated_at: at });
    this.external.push({ op: 'insert', legacyId });
    this.broadcast('places', 'INSERT', gid);
  }
  externalDeletePlace({ legacyId, gid = IDS.groupCouple }) {
    const ids = new Set(this.db.places.filter((p) => p.group_id === gid && p.legacy_id === legacyId).map((p) => p.id));
    this.db.places = this.db.places.filter((p) => !ids.has(p.id));
    this.db.place_seen = this.db.place_seen.filter((r) => !ids.has(r.place_id));
    this.external.push({ op: 'delete', legacyId, rows: ids.size });
    if (ids.size) this.broadcast('places', 'DELETE', gid);
  }

  // ---------- Realtime (Phoenix over WebSocket) ----------
  attachSocket(ws) {
    const url = new URL(ws.url());
    const vsn = url.searchParams.get('vsn') || '1.0.0';
    if (url.searchParams.get('apikey') !== this.key) this.badKeys.push('/realtime/v1/websocket');
    const sock = { ws, vsn, channels: new Map() };
    this.sockets.add(sock);
    const send = (joinRef, ref, topic, event, payload) => {
      const msg = vsn.startsWith('2') ? [joinRef, ref, topic, event, payload] : { join_ref: joinRef, ref, topic, event, payload };
      try { ws.send(JSON.stringify(msg)); } catch { /* socket closed */ }
    };
    sock.send = send;
    ws.onMessage((raw) => {
      if (typeof raw !== 'string') return;
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      const [joinRef, ref, topic, event, payload] = Array.isArray(m) ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
      if (topic === 'phoenix' && event === 'heartbeat') { this.realtime.heartbeats++; return send(null, ref, 'phoenix', 'phx_reply', { status: 'ok', response: {} }); }
      if (event === 'phx_join') {
        this.realtime.joins++;
        const token = payload && payload.access_token;
        const uid = token ? subFromJwt(token) : null;
        const gid = this.groupOf(uid);
        const wanted = (payload && payload.config && payload.config.postgres_changes) || [];
        const expectedTopic = gid ? `realtime:radar-${gid}` : null;
        if (!gid || topic !== expectedTopic || wanted.some((b) => b.event === 'DELETE' ? b.filter != null : b.filter !== `group_id=eq.${gid}`)) {
          this.realtime.rejected.push({ hasToken: !!token, uidKnown: !!uid, gidKnown: !!gid, topicMatches: topic === expectedTopic, bindings: wanted.length, invalidBindings: wanted.filter((b) => b.event === 'DELETE' ? b.filter != null : b.filter !== `group_id=eq.${gid}`).map((b) => ({ table: b.table, event: b.event, hasFilter: b.filter != null })) });
          return send(joinRef, ref, topic, 'phx_reply', { status: 'error', response: { reason: 'synthetic mock: unauthorized topic' } });
        }
        this.realtime.accepted++;
        const bindings = wanted.map((b, i) => ({ ...b, id: 1000 + i }));
        sock.channels.set(topic, { joinRef, gid, bindings });
        return send(joinRef, ref, topic, 'phx_reply', { status: 'ok', response: { postgres_changes: bindings } });
      }
      if (event === 'phx_leave') { sock.channels.delete(topic); return send(joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }); }
      if (ref) send(joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} });
    });
    ws.onClose(() => this.sockets.delete(sock));
  }

  broadcast(table, type, gid) {
    for (const sock of this.sockets) {
      for (const [topic, ch] of sock.channels) {
        if (ch.gid !== gid) continue;
        const ids = ch.bindings.filter((b) => b.table === table && (b.event === '*' || b.event === type)).map((b) => b.id);
        if (!ids.length) continue;
        this.realtime.pushes++;
        // Payload carries no row data: the app only uses it as a signal to refetch.
        sock.send(ch.joinRef, null, topic, 'postgres_changes', {
          ids, data: { schema: 'public', table, commit_timestamp: this.stamp(), type, columns: [], record: {}, old_record: {}, errors: null },
        });
      }
    }
  }

  summary() {
    const counts = Object.fromEntries(Object.entries(this.db).map(([k, v]) => [k, v.length]));
    return { kind: 'synthetic in-memory mock (NOT real Supabase; access rules are NOT equivalent to real RLS)', origin: this.origin, counts,
      requests: this.log.length, violations: this.violations, badKeys: [...new Set(this.badKeys)], storageHits: this.storageHits, functionsHits: this.functionsHits, rpcHits: this.rpcHits,
      rpcCalls: this.rpcCalls, external: this.external, writes: this.writes.map(({ patch, ...w }) => w), tripReleases: this.tripReleases, injectedFailures: this.injectedFailures, statusChanges: this.statusChanges, eventTransitions: this.eventTransitions,
      profileUpdates: this.profileUpdates.map((u) => ({ ...u, uid: u.uid === IDS.userA ? 'A' : u.uid === IDS.userB ? 'B' : u.uid ? 'outro' : null, targets: u.targets.map((t) => (t === IDS.userA ? 'A' : t === IDS.userB ? 'B' : 'outro')) })),
      realtime: this.realtime };
  }
}

module.exports = { SUPABASE_ORIGIN, PUBLISHABLE_KEY, FIXED_NOW, IDS, USERS, TEXT, UX, NICHE_MAX_KEYS, COLUMNS, LEGACY, LEGACY_ID_RANGE, AVATAR, MockBackend, syntheticJwt, subFromJwt };
