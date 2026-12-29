import type {Place, Profile, Snapshot, UUID} from './types';

export const BACKUP_APP = 'nosso-radar';
export const BACKUP_SCHEMA = 2;
export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;

type Row = Record<string, unknown>;

const VERSIONED = ['id', 'group_id', 'version', 'created_at', 'updated_at'] as const;
const FIELDS = {
  group: ['id', 'name'],
  profiles: ['user_id', 'display_name'],
  places: [...VERSIONED, 'author_id', 'legacy_id', 'title', 'type', 'description', 'categories', 'cuisine', 'vegan', 'address', 'lat', 'lng', 'cost', 'cost_kind'],
  events: [...VERSIONED, 'author_id', 'legacy_id', 'place_id', 'title', 'expected_for', 'kind', 'category', 'art', 'description', 'destination', 'status', 'previous_status', 'date', 'time', 'cost', 'cost_kind', 'person_costs', 'niche', 'has_list', 'purchase_mode', 'archived', 'completed_at', 'completed_by'],
  interests: ['group_id', 'event_id', 'user_id', 'created_at'],
  seen: ['group_id', 'place_id', 'user_id', 'created_at'],
  items: [...VERSIONED, 'author_id', 'event_id', 'trip_event_id', 'legacy_id', 'name', 'qty', 'note', 'category', 'bought'],
  comments: [...VERSIONED, 'event_id', 'author_id', 'text'],
  gifts: [...VERSIONED, 'owner_id', 'recipient', 'idea', 'occasion', 'url', 'note'],
  dates: [...VERSIONED, 'author_id', 'title', 'day', 'month', 'start_year'],
} as const;

const pick = (source: unknown, keys: readonly string[]): Row => {
  const row = (source ?? {}) as Row;
  const out: Row = {};
  for (const key of keys) if (Object.prototype.hasOwnProperty.call(row, key)) out[key] = structuredClone(row[key]);
  return out;
};
const pickAll = (rows: unknown[] | undefined, keys: readonly string[]) => (rows ?? []).map((r) => pick(r, keys));

export interface BackupEnvelope {
  app: typeof BACKUP_APP;
  schema: typeof BACKUP_SCHEMA;
  exportedAt: string;
  ownerId: UUID;
  data: {
    group: Row; profiles: Row[]; places: Row[]; events: Row[]; interests: Row[];
    seen: Row[]; items: Row[]; comments: Row[]; gifts: Row[]; dates: Row[];
  };
}

export function buildBackup(snapshot: Snapshot, userId: UUID, now: Date = new Date()): BackupEnvelope {
  if (!userId) throw new Error('Usuário não identificado; o backup não foi gerado.');
  return {
    app: BACKUP_APP,
    schema: BACKUP_SCHEMA,
    exportedAt: now.toISOString(),
    ownerId: userId,
    data: {
      group: pick(snapshot.group, FIELDS.group),
      profiles: pickAll(snapshot.profiles, FIELDS.profiles),
      places: pickAll(snapshot.places, FIELDS.places),
      events: pickAll(snapshot.events, FIELDS.events),
      interests: pickAll(snapshot.interests, FIELDS.interests),
      seen: pickAll(snapshot.seen, FIELDS.seen),
      items: pickAll(snapshot.items, FIELDS.items),
      comments: pickAll(snapshot.comments, FIELDS.comments),
      gifts: pickAll((snapshot.gifts ?? []).filter((g) => g?.owner_id === userId), FIELDS.gifts),
      dates: pickAll(snapshot.dates, FIELDS.dates),
    },
  };
}

export const backupFileName = (now: Date = new Date()) => `nosso-radar-backup-${now.toISOString().slice(0, 10)}.json`;

export type BackupKind =
  | {kind: 'legacy'}
  | {kind: 'legacy-unsupported'; reason: string}
  | {kind: 'schema2'}
  | {kind: 'invalid'; reason: string};

export function detectBackupKind(text: string): BackupKind {
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) return {kind: 'invalid', reason: 'Arquivo grande demais para um backup do Nosso Radar (limite 8 MB).'};
  let data: unknown;
  try { data = JSON.parse(text); } catch { return {kind: 'invalid', reason: 'O arquivo não é um JSON válido.'}; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {kind: 'invalid', reason: 'Formato de backup não reconhecido.'};
  let obj = data as Row;
  if (Object.prototype.hasOwnProperty.call(obj, 'app')) {
    if (obj.app !== BACKUP_APP) return {kind: 'invalid', reason: 'O arquivo não é um backup do Nosso Radar.'};
    if (obj.schema === BACKUP_SCHEMA) return {kind: 'schema2'};
    if (obj.schema !== 1 || !obj.data || typeof obj.data !== 'object' || Array.isArray(obj.data)) return {kind: 'invalid', reason: 'Versão de backup do Nosso Radar desconhecida.'};
    obj = obj.data as Row;
  }
  if (!Array.isArray(obj.places)) return {kind: 'invalid', reason: 'Formato de backup não reconhecido: não há lista de lugares.'};
  const extra: string[] = [];
  if (Array.isArray(obj.plans) && obj.plans.length) extra.push(`${obj.plans.length} evento(s)`);
  if (Array.isArray(obj.items) && obj.items.length) extra.push(`${obj.items.length} item(ns) de compra`);
  if (extra.length) return {kind: 'legacy-unsupported', reason: `Este backup antigo também tem ${extra.join(' e ')}, que esta importação ainda não suporta. Nada foi enviado; o arquivo original continua intacto.`};
  return {kind: 'legacy'};
}

export interface LegacyPlaceRecord {
  legacy_id: number; author_id: UUID; title: string; type: string; description: string;
  categories: string[]; cuisine: string; vegan: Place['vegan']; address: string;
  lat: number | null; lng: number | null; cost: number | null; cost_kind: Place['cost_kind'];
}
const LEGACY_KEYS = ['legacy_id', 'author_id', 'title', 'type', 'description', 'categories', 'cuisine', 'vegan', 'address', 'lat', 'lng', 'cost', 'cost_kind'] as const;

const isStr = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function validateLegacyPayload(input: unknown, profiles: Profile[], groupId: UUID): LegacyPlaceRecord[] {
  const list = Array.isArray(input) ? input : (input && typeof input === 'object' && Array.isArray((input as Row).places) ? (input as Row).places as unknown[] : null);
  if (!list) throw new Error('O leitor do backup não devolveu uma lista de lugares.');
  if (!list.length) throw new Error('O backup não tem lugares para importar.');
  const authors = new Set(profiles.filter((p) => p.group_id === groupId).map((p) => p.user_id));
  const seen = new Set<number>();
  return list.map((raw, i) => {
    const r = (raw ?? {}) as Row;
    const where = `Lugar ${i + 1}`;
    if (!Number.isSafeInteger(r.legacy_id) || (r.legacy_id as number) <= 0) throw new Error(`${where}: ID antigo inválido.`);
    const id = r.legacy_id as number;
    if (seen.has(id)) throw new Error(`${where}: ID antigo ${id} repetido no arquivo.`);
    seen.add(id);
    if (typeof r.author_id !== 'string' || !authors.has(r.author_id)) throw new Error(`${where} (ID ${id}): autor não corresponde a um perfil deste casal.`);
    if (!isStr(r.title, 160) || !(r.title as string).trim()) throw new Error(`${where} (ID ${id}): título ausente ou longo demais.`);
    for (const k of ['type', 'cuisine', 'address'] as const) if (!isStr(r[k], 300)) throw new Error(`${where} (ID ${id}): campo ${k} inválido.`);
    if (!isStr(r.description, 2000)) throw new Error(`${where} (ID ${id}): descrição inválida.`);
    if (!Array.isArray(r.categories) || r.categories.length > 120 || !r.categories.every((c) => isStr(c, 240))) throw new Error(`${where} (ID ${id}): categorias inválidas.`);
    if (!['unknown', 'yes', 'no'].includes(r.vegan as string)) throw new Error(`${where} (ID ${id}): informação vegana inválida.`);
    if (!['person', 'total'].includes(r.cost_kind as string)) throw new Error(`${where} (ID ${id}): tipo de custo inválido.`);
    if (r.cost !== null && (!isNum(r.cost) || (r.cost as number) < 0 || (r.cost as number) > 10_000_000)) throw new Error(`${where} (ID ${id}): custo inválido.`);
    const hasLat = r.lat !== null, hasLng = r.lng !== null;
    if (hasLat !== hasLng) throw new Error(`${where} (ID ${id}): coordenada incompleta.`);
    if (hasLat && (!isNum(r.lat) || !isNum(r.lng) || Math.abs(r.lat as number) > 90 || Math.abs(r.lng as number) > 180)) throw new Error(`${where} (ID ${id}): coordenada fora do intervalo.`);
    return pick(r, LEGACY_KEYS) as unknown as LegacyPlaceRecord;
  });
}

export interface LegacyPreview {
  all: LegacyPlaceRecord[];
  toImport: LegacyPlaceRecord[];
  existing: LegacyPlaceRecord[];
  byAuthor: {name: string; count: number}[];
}

export function legacyPreview(records: LegacyPlaceRecord[], places: Place[], profiles: Profile[]): LegacyPreview {
  const known = new Set(places.map((p) => p.legacy_id).filter((v): v is number => v !== null));
  const toImport = records.filter((r) => !known.has(r.legacy_id));
  const existing = records.filter((r) => known.has(r.legacy_id));
  const counts = new Map<UUID, number>();
  for (const r of records) counts.set(r.author_id, (counts.get(r.author_id) ?? 0) + 1);
  const byAuthor = [...counts].map(([id, count]) => ({name: authorName(id, profiles), count}));
  return {all: records, toImport, existing, byAuthor};
}

export const authorName = (id: UUID, profiles: Profile[]) => profiles.find((p) => p.user_id === id)?.display_name || 'Perfil sem nome';

export interface ImportResult { imported: number; skipped: number; }
export function parseImportResult(data: unknown): ImportResult {
  const r = (Array.isArray(data) ? data[0] : data) as Row | null;
  if (!r || !Number.isSafeInteger(r.imported) || !Number.isSafeInteger(r.skipped)) throw new Error('O servidor não confirmou as contagens da importação. Recarregue os dados antes de tentar de novo.');
  return {imported: r.imported as number, skipped: r.skipped as number};
}
