import type { Profile, UUID } from './types';

// Mirrors the validator of design/revisao-08/storage.js so a backup accepted there is accepted here, places only.
export const LEGACY_AUTHORS = ['André', 'Laura'] as const;
export type LegacyAuthor = (typeof LEGACY_AUTHORS)[number];
export type LegacyAuthorMap = Partial<Record<LegacyAuthor, UUID>>;

export const LEGACY_PLACE_TYPES = ['casa', 'restaurante', 'cafe', 'bar', 'mercado', 'loja', 'parque', 'cinema', 'teatro', 'academia', 'museu', 'saude', 'servico', 'outro'] as const;
export const LEGACY_CUISINES = ['', 'brasileira', 'arabe', 'italiana', 'japonesa', 'mexicana', 'indiana', 'chinesa', 'coreana', 'variada', 'outra'] as const;
const VEGAN = ['unknown', 'yes', 'no'] as const;

export const LEGACY_MAX_BYTES = 8 * 1024 * 1024;
const MAX_PLACES = 1000;
const MAX_CATEGORIES = 120;
const MAX_IMAGE_CHARS = 1_500_000;
const MAX_ERRORS = 8;
const APP = 'nosso-radar';
const SCHEMA = 1;
const PLACE_REQUIRED = ['id', 'title', 'type', 'description', 'categories', 'cost', 'costKind', 'address', 'lat', 'lng', 'author', 'seenBy'];
const PLACE_OPTIONAL = ['cuisine', 'vegan'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LegacyImportError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Backup não importado: ${problems.slice(0, 3).join('; ')}`);
    this.name = 'LegacyImportError';
    this.problems = problems;
  }
}

export interface LegacyInspection {
  rows: Array<Record<string, unknown>>;
  warnings: string[];
  authors: Record<LegacyAuthor, UUID | null>;
  byAuthor: Record<LegacyAuthor, number>;
  withCoordinates: number;
}

type Plain = Record<string, unknown>;
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
function isPlain(v: unknown): v is Plain {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || Object.getPrototypeOf(proto) === null;
}
const normalizeName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export function suggestLegacyAuthorMap(profiles: Profile[], groupId: UUID): LegacyAuthorMap {
  const map: LegacyAuthorMap = {};
  for (const name of LEGACY_AUTHORS) {
    const hits = profiles.filter((p) => p.group_id === groupId && normalizeName(p.display_name) === normalizeName(name));
    if (hits.length === 1) map[name] = hits[0].user_id;
  }
  return map;
}

export function inspectLegacyBackup(text: string, profiles: Profile[], groupId: UUID, authorMap?: LegacyAuthorMap): LegacyInspection {
  if (typeof text !== 'string') throw new LegacyImportError(['arquivo vazio']);
  if (text.length > LEGACY_MAX_BYTES || new TextEncoder().encode(text).byteLength > LEGACY_MAX_BYTES) throw new LegacyImportError(['arquivo maior que 8 MB']);
  if (!text.trim()) throw new LegacyImportError(['arquivo vazio']);
  if (!UUID_RE.test(groupId)) throw new LegacyImportError(['grupo inválido']);

  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new LegacyImportError(['arquivo não é um JSON válido']); }

  const errors: string[] = [];
  const fail = (path: string, msg: string): undefined => { if (errors.length < MAX_ERRORS) errors.push(`${path}: ${msg}`); return undefined; };
  const stop = () => { if (errors.length) throw new LegacyImportError(errors); };
  const keys = (o: unknown, path: string, required: readonly string[], optional: readonly string[] = []): o is Plain => {
    if (!isPlain(o)) { fail(path, 'precisa ser um objeto'); return false; }
    const extra = Object.keys(o).filter((k) => !required.includes(k) && !optional.includes(k));
    if (extra.length) { fail(path, `campo desconhecido: ${extra.slice(0, 3).join(', ')}`); return false; }
    const missing = required.filter((k) => !own(o, k));
    if (missing.length) { fail(path, `campo ausente: ${missing.slice(0, 3).join(', ')}`); return false; }
    return true;
  };
  const text_ = (v: unknown, path: string, max: number, required = false, multiline = false): string | undefined => {
    if (typeof v !== 'string') return fail(path, 'precisa ser texto');
    if (v.length > max) return fail(path, `texto acima de ${max} caracteres`);
    if (required && !v.trim()) return fail(path, 'texto obrigatório');
    if ((multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : /[\u0000-\u0008\u000a-\u001f\u007f]/).test(v)) return fail(path, 'caractere de controle não permitido');
    return v;
  };
  const oneOf = <T extends string>(v: unknown, list: readonly T[], path: string): T | undefined =>
    (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fail(path, 'valor não permitido'));

  let data: unknown = parsed;
  if (isPlain(parsed) && own(parsed, 'app')) {
    if (parsed.app !== APP) throw new LegacyImportError(['arquivo não é um backup do Nosso Radar']);
    if (parsed.schema !== SCHEMA) throw new LegacyImportError([typeof parsed.schema === 'number' && parsed.schema > SCHEMA ? 'versão de backup mais nova que o suportado' : 'versão de backup desconhecida']);
    if (!keys(parsed, 'arquivo', ['app', 'schema', 'data'], ['savedAt'])) stop();
    if (own(parsed, 'savedAt') && (typeof parsed.savedAt !== 'string' || parsed.savedAt.length > 40)) throw new LegacyImportError(['arquivo: savedAt inválido']);
    data = parsed.data;
  }
  if (!keys(data, 'dados', ['places', 'plans', 'items', 'nextId'], ['profiles'])) stop();
  const d = data as Plain;

  // Importing only places from a backup that also holds events or items would drop them silently.
  if (!Array.isArray(d.plans)) fail('eventos', 'precisa ser uma lista');
  else if (d.plans.length) fail('eventos', `o backup tem ${d.plans.length} evento(s); esta importação traz só lugares e não pode descartá-los`);
  if (!Array.isArray(d.items)) fail('itens', 'precisa ser uma lista');
  else if (d.items.length) fail('itens', `o backup tem ${d.items.length} item(ns) de compra; esta importação traz só lugares e não pode descartá-los`);
  if (!Array.isArray(d.places)) fail('lugares', 'precisa ser uma lista');
  else if (d.places.length > MAX_PLACES) fail('lugares', `mais de ${MAX_PLACES} registros`);
  else if (!d.places.length) fail('lugares', 'nenhum lugar no backup');
  stop();

  const warnings: string[] = [];
  if (own(d, 'profiles')) {
    if (keys(d.profiles, 'perfis', [], LEGACY_AUTHORS)) {
      let images = 0;
      for (const name of LEGACY_AUTHORS) {
        if (!own(d.profiles, name)) continue;
        const p = d.profiles[name];
        if (!keys(p, `perfis.${name}`, ['image'])) continue;
        if (p.image === null) continue;
        if (typeof p.image !== 'string' || p.image.length > MAX_IMAGE_CHARS) { fail(`perfis.${name}.image`, 'imagem inválida'); continue; }
        images += 1;
      }
      if (images) warnings.push(`${images} foto(s) de perfil do backup foram ignoradas; cada pessoa envia a própria foto no perfil.`);
    }
  }

  const groupProfiles = profiles.filter((p) => p.group_id === groupId);
  const map = authorMap ?? suggestLegacyAuthorMap(profiles, groupId);
  const ids = new Set<number>();
  const byAuthor: Record<LegacyAuthor, number> = { André: 0, Laura: 0 };
  let withCoordinates = 0;
  let seenMarks = 0;

  const drafts = (d.places as unknown[]).map((p, i) => {
    const path = `lugares[${i}]`;
    if (!keys(p, path, PLACE_REQUIRED, PLACE_OPTIONAL)) return null;
    let legacyId: number | undefined;
    if (!Number.isSafeInteger(p.id) || (p.id as number) < 1) fail(`${path}.id`, 'ID precisa ser inteiro positivo');
    else if (ids.has(p.id as number)) fail(`${path}.id`, `ID ${p.id} repetido`);
    else { legacyId = p.id as number; ids.add(legacyId); }

    const hasLat = p.lat !== null, hasLng = p.lng !== null;
    if (hasLat !== hasLng) fail(path, 'latitude e longitude precisam vir juntas');
    else if (hasLat && !(typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180)) fail(path, 'coordenadas inválidas');
    else if (hasLat) withCoordinates += 1;

    const categories: string[] = [];
    if (!Array.isArray(p.categories)) fail(`${path}.categories`, 'precisa ser uma lista');
    else if (p.categories.length > MAX_CATEGORIES) fail(`${path}.categories`, `mais de ${MAX_CATEGORIES} registros`);
    else {
      p.categories.forEach((c, j) => { const v = text_(c, `${path}.categories[${j}]`, 240, true); if (v !== undefined) categories.push(v); });
      if (new Set(categories).size !== categories.length) fail(`${path}.categories`, 'categoria repetida');
    }

    const cost = p.cost === null || (typeof p.cost === 'number' && Number.isFinite(p.cost) && p.cost >= 0 && p.cost <= 10_000_000) ? p.cost : fail(`${path}.cost`, 'valor precisa ser vazio ou entre 0 e 10.000.000');
    if (!Array.isArray(p.seenBy) || p.seenBy.length > LEGACY_AUTHORS.length || p.seenBy.some((x) => !(LEGACY_AUTHORS as readonly unknown[]).includes(x)) || new Set(p.seenBy).size !== p.seenBy.length) fail(`${path}.seenBy`, 'lista de pessoas inválida');
    else seenMarks += p.seenBy.length;

    const author = oneOf(p.author, LEGACY_AUTHORS, `${path}.author`);
    if (author) byAuthor[author] += 1;
    return {
      author,
      row: {
        legacy_id: legacyId,
        title: text_(p.title, `${path}.title`, 160, true),
        type: oneOf(p.type, LEGACY_PLACE_TYPES, `${path}.type`),
        description: text_(p.description, `${path}.description`, 1500, false, true),
        categories,
        cuisine: own(p, 'cuisine') ? oneOf(p.cuisine, LEGACY_CUISINES, `${path}.cuisine`) : '',
        vegan: own(p, 'vegan') ? oneOf(p.vegan, VEGAN, `${path}.vegan`) : 'unknown',
        address: text_(p.address, `${path}.address`, 300),
        lat: p.lat,
        lng: p.lng,
        cost,
        cost_kind: oneOf(p.costKind, ['person', 'total'] as const, `${path}.costKind`),
      } as Record<string, unknown>,
    };
  });

  const maxId = Math.max(0, ...ids);
  if (!Number.isSafeInteger(d.nextId) || (d.nextId as number) <= maxId) fail('nextId', `precisa ser inteiro maior que o maior ID (${maxId})`);

  const authors: Record<LegacyAuthor, UUID | null> = { André: null, Laura: null };
  const used = new Map<UUID, LegacyAuthor>();
  for (const name of LEGACY_AUTHORS) {
    if (!byAuthor[name]) continue;
    const target = map[name];
    if (!target) { fail(`autoria`, `escolha o perfil de ${name}`); continue; }
    if (!groupProfiles.some((p) => p.user_id === target)) { fail(`autoria`, `perfil escolhido para ${name} não pertence a este grupo`); continue; }
    const other = used.get(target);
    if (other) { fail(`autoria`, `${other} e ${name} apontam para o mesmo perfil`); continue; }
    used.set(target, name);
    authors[name] = target;
  }
  stop();

  if (seenMarks) warnings.push(`${seenMarks} marcação(ões) de “já vimos” do backup não são importadas; cada pessoa marca de novo no app.`);
  const rows = drafts.map((x) => ({ ...x!.row, author_id: authors[x!.author!] }));
  return { rows, warnings, authors, byAuthor, withCoordinates };
}

export function parseLegacyPlaces(text: string, profiles: Profile[], groupId: UUID, authorMap?: LegacyAuthorMap): Array<Record<string, unknown>> {
  return inspectLegacyBackup(text, profiles, groupId, authorMap).rows;
}
