// Replaces or removes the caller's own avatar. verify_jwt = true at the gateway, and the token is still re-validated with
// auth.getUser because the gateway also lets publishable/secret API keys through on Authorization.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.121.0';
import { corsHeaders as sdkCorsHeaders } from 'npm:@supabase/supabase-js@2.121.0/cors';
import {
  ImageMagick, initializeImageMagick, MagickFormat, MagickGeometry, MagickReadSettings, ResourceLimits,
} from 'npm:@imagemagick/magick-wasm@0.0.47';

const BUCKET = 'avatars';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BODY_BYTES = MAX_FILE_BYTES + 64 * 1024;
const MAX_SIDE = 3000;
const MAX_PIXELS = 9_000_000;
const DECODER_MEMORY_BYTES = 128 * 1024 * 1024;
const OUTPUT_SIDE = 512;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ErrorCode =
  | 'origin_not_allowed' | 'method_not_allowed' | 'unauthorized' | 'forbidden' | 'payload_too_large'
  | 'invalid_request' | 'unsupported_image' | 'image_dimensions' | 'conflict' | 'server_error';
const STATUS: Record<ErrorCode, number> = {
  origin_not_allowed: 403, method_not_allowed: 405, unauthorized: 401, forbidden: 403, payload_too_large: 413,
  invalid_request: 400, unsupported_image: 415, image_dimensions: 422, conflict: 409, server_error: 500,
};
class HttpError extends Error {
  constructor(readonly code: ErrorCode, readonly detail = '') { super(code); }
}

// #region image-core (no Deno/network access; exercised locally by docs/AVATAR.md procedure)
export type ImageKind = 'jpeg' | 'png' | 'webp';

export function sniffImage(b: Uint8Array): ImageKind | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'png';
  if (b.length >= 16 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  return null;
}

function ascii(b: Uint8Array, at: number, len: number): string {
  return String.fromCharCode(...b.subarray(at, at + len));
}

// Header dimensions are read before decoding so a decompression bomb is rejected without allocating pixels.
export function headerSize(b: Uint8Array, kind: ImageKind): { width: number; height: number; animated: boolean } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (kind === 'png') {
    if (b.length < 24 || ascii(b, 12, 4) !== 'IHDR') return null;
    let animated = false;
    for (let at = 8; at + 8 <= b.length;) {
      const len = v.getUint32(at);
      const type = ascii(b, at + 4, 4);
      if (type === 'acTL') { animated = true; break; }
      if (type === 'IDAT' || type === 'IEND') break;
      at += 12 + len;
    }
    return { width: v.getUint32(16), height: v.getUint32(20), animated };
  }
  if (kind === 'jpeg') {
    for (let at = 2; at + 9 < b.length;) {
      if (b[at] !== 0xff) return null;
      const marker = b[at + 1];
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) return null;
      const len = v.getUint16(at + 2);
      if (len < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { height: v.getUint16(at + 5), width: v.getUint16(at + 7), animated: false };
      at += 2 + len;
    }
    return null;
  }
  if (b.length < 30) return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff, animated: false };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const bits = v.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (chunk === 'VP8X') {
    const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
    const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
    return { width: w, height: h, animated: (b[20] & 0x02) !== 0 };
  }
  return null;
}

export function assertAcceptable(bytes: Uint8Array): ImageKind {
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) throw new HttpError('payload_too_large');
  const kind = sniffImage(bytes);
  if (!kind) throw new HttpError('unsupported_image', 'magic');
  const size = headerSize(bytes, kind);
  if (!size || size.width < 1 || size.height < 1) throw new HttpError('unsupported_image', 'header');
  if (size.animated) throw new HttpError('unsupported_image', 'animated');
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) throw new HttpError('image_dimensions');
  return kind;
}

const FORMAT: Record<ImageKind, MagickFormat> = { jpeg: MagickFormat.Jpeg, png: MagickFormat.Png, webp: MagickFormat.WebP };

export function configureLimits(): void {
  ResourceLimits.width = BigInt(MAX_SIDE);
  ResourceLimits.height = BigInt(MAX_SIDE);
  ResourceLimits.area = BigInt(MAX_PIXELS);
  ResourceLimits.memory = BigInt(DECODER_MEMORY_BYTES);
  ResourceLimits.maxMemoryRequest = BigInt(DECODER_MEMORY_BYTES);
}

// Decoder forced to the sniffed format so ImageMagick never auto-detects other coders (SVG, MVG, etc.).
export function reencodeAvatar(bytes: Uint8Array): Uint8Array {
  const kind = assertAcceptable(bytes);
  const settings = new MagickReadSettings({ format: FORMAT[kind], frameIndex: 0, frameCount: 1 });
  let out: Uint8Array;
  try {
    out = ImageMagick.read(bytes, settings, (img) => {
      if (img.width > MAX_SIDE || img.height > MAX_SIDE) throw new HttpError('image_dimensions');
      img.autoOrient();
      const side = Math.min(img.width, img.height);
      if (img.width !== img.height) {
        img.crop(new MagickGeometry(Math.floor((img.width - side) / 2), Math.floor((img.height - side) / 2), side, side));
        img.resetPage();
      }
      if (side > OUTPUT_SIDE) img.resize(OUTPUT_SIDE, OUTPUT_SIDE);
      img.strip();
      img.quality = 82;
      return img.write(MagickFormat.WebP, (data) => Uint8Array.from(data));
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('unsupported_image', 'decode');
  }
  if (out.length === 0 || out.length > MAX_OUTPUT_BYTES || sniffImage(out) !== 'webp') throw new HttpError('server_error', 'encode');
  return out;
}
// #endregion image-core

let magickReady: Promise<void> | null = null;
function ensureMagick(): Promise<void> {
  magickReady ??= (async () => {
    // Package export ./magick.wasm maps to dist/x86/magick.wasm inside the pinned npm package; no runtime download.
    const wasm = await Deno.readFile(new URL(import.meta.resolve('npm:@imagemagick/magick-wasm@0.0.47/magick.wasm')));
    await initializeImageMagick(wasm);
    configureLimits();
  })().catch((error) => { magickReady = null; throw error; });
  return magickReady;
}

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new HttpError('server_error', `env ${name}`);
  return value;
}

// Platform injects named keys as JSON (SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS); the CLI uses the singular
// names; older projects only have SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY.
function projectKey(jsonName: string, singleName: string, legacyName: string): string {
  const raw = Deno.env.get(jsonName);
  if (raw) {
    try {
      const key = (JSON.parse(raw) as Record<string, unknown>).default;
      if (typeof key === 'string' && key) return key;
    } catch { /* fall back to single/legacy names */ }
  }
  return Deno.env.get(singleName) || env(legacyName);
}

function allowedOrigins(): Set<string> {
  return new Set((Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim())
    .filter((s) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(s) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(s)));
}

function corsHeaders(origin: string): Headers {
  return new Headers({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': sdkCorsHeaders['Access-Control-Allow-Headers'],
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  });
}

function json(body: unknown, status: number, origin: string | null): Response {
  const headers = origin ? corsHeaders(origin) : new Headers({ Vary: 'Origin' });
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(JSON.stringify(body), { status, headers });
}

async function readBounded(req: Request): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) throw new HttpError('payload_too_large');
  if (!req.body) throw new HttpError('invalid_request', 'body');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel(); throw new HttpError('payload_too_large'); }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { body.set(c, at); at += c.byteLength; }
  return body;
}

async function parseForm(req: Request): Promise<{ action: 'upload' | 'delete'; file: Uint8Array | null }> {
  const type = req.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data;\s*boundary=/i.test(type)) throw new HttpError('invalid_request', 'content-type');
  const raw = await readBounded(req);
  let form: FormData;
  try { form = await new Response(raw, { headers: { 'content-type': type } }).formData(); } catch { throw new HttpError('invalid_request', 'form'); }
  const keys = [...new Set([...form.keys()])];
  if (keys.some((k) => k !== 'action' && k !== 'file') || form.getAll('action').length !== 1 || form.getAll('file').length > 1) throw new HttpError('invalid_request', 'fields');
  const action = form.get('action');
  if (action === 'delete') {
    if (form.has('file')) throw new HttpError('invalid_request', 'file on delete');
    return { action, file: null };
  }
  if (action !== 'upload') throw new HttpError('invalid_request', 'action');
  const file = form.get('file');
  if (!(file instanceof Blob)) throw new HttpError('invalid_request', 'file');
  if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new HttpError('payload_too_large');
  return { action, file: new Uint8Array(await file.arrayBuffer()) };
}

interface Caller { userId: string; groupId: string; avatarPath: string | null; }

async function authenticate(req: Request): Promise<Caller> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header);
  if (!match) throw new HttpError('unauthorized');
  const userClient = createClient(env('SUPABASE_URL'), projectKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY'), {
    global: { headers: { Authorization: header } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data: auth, error: authError } = await userClient.auth.getUser(match[1]);
  if (authError || !auth?.user || !UUID_RE.test(auth.user.id)) throw new HttpError('unauthorized');
  const { data: profile, error } = await userClient.from('profiles')
    .select('user_id, group_id, avatar_path').eq('user_id', auth.user.id).maybeSingle();
  if (error) throw new HttpError('server_error', 'profile read');
  if (!profile || profile.user_id !== auth.user.id || !UUID_RE.test(profile.group_id)) throw new HttpError('forbidden');
  return { userId: profile.user_id, groupId: profile.group_id, avatarPath: profile.avatar_path };
}

const ownsPath = (c: Caller, path: string | null): path is string =>
  !!path && path.startsWith(`${c.groupId}/${c.userId}/`) && /^[A-Za-z0-9_-]{1,64}\.(webp|png|jpg|jpeg)$/.test(path.slice(c.groupId.length + c.userId.length + 2));

function admin(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), projectKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

// Optimistic swap: only succeeds if avatar_path is still the value read at authentication time.
async function swapAvatarPath(db: SupabaseClient, c: Caller, next: string | null): Promise<boolean> {
  let q = db.from('profiles').update({ avatar_path: next }).eq('user_id', c.userId).eq('group_id', c.groupId);
  q = c.avatarPath === null ? q.is('avatar_path', null) : q.eq('avatar_path', c.avatarPath);
  const { data, error } = await q.select('user_id');
  if (error) throw new HttpError('server_error', 'profile update');
  return Array.isArray(data) && data.length === 1;
}

async function removeQuietly(db: SupabaseClient, path: string, why: string): Promise<void> {
  const { error } = await db.storage.from(BUCKET).remove([path]);
  if (error) console.error(JSON.stringify({ fn: 'avatar', event: 'orphan_remove_failed', why }));
}

async function assertPrivateBucket(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.storage.getBucket(BUCKET);
  if (error || !data || data.public) throw new HttpError('server_error', 'bucket not private');
}

async function handleUpload(c: Caller, file: Uint8Array): Promise<Response> {
  await ensureMagick();
  const webp = reencodeAvatar(file);
  const db = admin();
  await assertPrivateBucket(db);
  const path = `${c.groupId}/${c.userId}/${crypto.randomUUID()}.webp`;
  const { error } = await db.storage.from(BUCKET).upload(path, webp, { contentType: 'image/webp', upsert: false, cacheControl: '3600' });
  if (error) throw new HttpError('server_error', 'upload');
  let swapped = false;
  try { swapped = await swapAvatarPath(db, c, path); } finally { if (!swapped) await removeQuietly(db, path, 'new after failed swap'); }
  if (!swapped) throw new HttpError('conflict');
  if (ownsPath(c, c.avatarPath)) await removeQuietly(db, c.avatarPath, 'previous');
  return json({ ok: true, avatar_path: path }, 200, null);
}

async function handleDelete(c: Caller): Promise<Response> {
  if (c.avatarPath === null) return json({ ok: true, avatar_path: null }, 200, null);
  const db = admin();
  if (!(await swapAvatarPath(db, c, null))) throw new HttpError('conflict');
  if (ownsPath(c, c.avatarPath)) await removeQuietly(db, c.avatarPath, 'deleted');
  return json({ ok: true, avatar_path: null }, 200, null);
}

async function handle(req: Request): Promise<Response> {
  const caller = await authenticate(req);
  const form = await parseForm(req);
  return form.action === 'upload' ? handleUpload(caller, form.file!) : handleDelete(caller);
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const allowed = origin !== null && allowedOrigins().has(origin);
  if (!allowed) return json({ error: 'origin_not_allowed' }, STATUS.origin_not_allowed, null);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, STATUS.method_not_allowed, origin);
  try {
    const res = await handle(req);
    corsHeaders(origin).forEach((v, k) => res.headers.set(k, v));
    return res;
  } catch (error) {
    const code: ErrorCode = error instanceof HttpError ? error.code : 'server_error';
    const detail = error instanceof HttpError ? error.detail : 'unexpected';
    if (STATUS[code] >= 500) console.error(JSON.stringify({ fn: 'avatar', code, detail }));
    return json({ error: code }, STATUS[code], origin);
  }
});
