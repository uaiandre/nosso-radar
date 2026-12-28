#!/usr/bin/env node
// Pre-publish gate: inspects only the built dist/ folder. Never reads backups, prints or source.
import { readdirSync, readFileSync, lstatSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Optional argument exists only so the scanner can be exercised on synthetic fixtures.
const DIST = resolve(process.argv[2] ?? join(APP_ROOT, 'dist'));

const errors = [];
const warnings = [];
const rel = (abs) => relative(DIST, abs).split(sep).join('/');
const fail = (file, msg) => errors.push(`${file}: ${msg}`);
const warn = (file, msg) => warnings.push(`${file}: ${msg}`);

const TEXT_EXT = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.webmanifest', '.json', '.txt', '.xml']);
const FORBIDDEN_EXT = new Set(['.map', '.sql', '.ts', '.tsx', '.jsx', '.log', '.zip', '.7z', '.tar', '.gz', '.pem', '.key', '.p12', '.pfx', '.db', '.sqlite', '.sqlite3', '.dump', '.bak', '.csv', '.xlsx', '.docx', '.json']);
const ALLOWED_DOTFILES = new Set(['.nojekyll']);
const FORBIDDEN_DIRS = /^(tests?|__tests__|e2e|supabase|backups?|prints?|capturas.*|recupera.*|recovery|design|docs|node_modules|src|\.git|\.github|\.private|\.supabase)$/i;
const TEST_FILE = /\.(test|spec)\.[a-z0-9]+$/i;
const PRIVATE_NAME = /(backup|recupera|recovery|prints?[-_.]|captura|pins[-_]|snapshot|export[-_]privad)/i;
const HASHED_CHUNK = /^assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(js|css)$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = lstatSync(abs);
    const r = rel(abs);
    if (st.isSymbolicLink()) {
      fail(r, 'link simbólico não é permitido no artefato');
      continue;
    }
    if (st.isDirectory()) {
      if (FORBIDDEN_DIRS.test(name)) fail(r + '/', 'pasta não publicável');
      walk(abs, out);
    } else if (st.isFile()) {
      out.push(abs);
    }
  }
  return out;
}

function checkName(abs) {
  const r = rel(abs);
  const name = basename(abs);
  const ext = extname(name).toLowerCase();
  if (/^\.env/i.test(name) || /\.env(\.|$)/i.test(name)) return fail(r, 'arquivo .env no artefato');
  if (name.startsWith('.') && !ALLOWED_DOTFILES.has(name)) return fail(r, 'arquivo oculto no artefato');
  if (FORBIDDEN_EXT.has(ext)) return fail(r, `extensão ${ext} não publicável`);
  if (TEST_FILE.test(name)) return fail(r, 'arquivo de teste no artefato');
  // Hashed Vite chunks may legitimately carry module names (e.g. lib/backup.ts -> backup-<hash>.js).
  if (PRIVATE_NAME.test(name) && !HASHED_CHUNK.test(r)) fail(r, 'nome sugere backup/recuperação/print/dados privados');
}

function jwtRole(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(Buffer.from(part, 'base64').toString('utf8')).role;
  } catch {
    return undefined;
  }
}

// Literals such as /^sb_secret_/ or 'service_role' in client-side validation are fine;
// only real-looking credentials fail.
function checkSecrets(r, text) {
  if (/sb_secret_[A-Za-z0-9_-]{16,}/.test(text)) fail(r, 'contém chave sb_secret_');
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g)) {
    const role = jwtRole(m[0]);
    if (role === 'service_role') fail(r, 'contém JWT com role service_role');
    else if (role !== 'anon') warn(r, `JWT embutido com role ${role === undefined ? 'desconhecida' : JSON.stringify(role)}`);
  }
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) fail(r, 'contém chave privada PEM');
  if (/postgres(?:ql)?:\/\/[^\s:'"`/]+:[^\s@'"`]+@/i.test(text)) fail(r, 'contém string de conexão Postgres com senha');
  if (/SUPABASE_SERVICE_ROLE_KEY|SUPABASE_DB_PASSWORD|SUPABASE_ACCESS_TOKEN/.test(text)) fail(r, 'referência a variável secreta do Supabase');
  if (/(?:^|[^A-Za-z0-9_])(?:sk_live_|ghp_|github_pat_|AKIA[0-9A-Z]{16})/.test(text)) fail(r, 'contém token com formato de credencial');
}

const isExternal = (u) => /^(?:[a-z][a-z0-9+.-]*:)/i.test(u) || u.startsWith('#');

// GitHub Pages serves the project under /<repo>/, so root-absolute links would escape it.
function checkLocalRef(fromAbs, ref, what) {
  const r = rel(fromAbs);
  const url = ref.trim();
  if (!url || isExternal(url)) return;
  if (url.startsWith('//')) return fail(r, `${what} com URL protocol-relative: ${url}`);
  if (url.startsWith('/')) return fail(r, `${what} absoluto quebra deploy em subcaminho: ${url}`);
  const clean = decodeURIComponent(url.split(/[?#]/)[0]);
  if (!clean || clean === './' || clean === '.') return;
  const target = resolve(dirname(fromAbs), ...clean.split('/'));
  if (!target.startsWith(DIST + sep) && target !== DIST) return fail(r, `${what} sai de dist/: ${url}`);
  if (!existsSync(target)) fail(r, `${what} aponta para arquivo inexistente: ${url}`);
}

function checkHtml(abs, text) {
  if (/\/src\/[^"']+\.(tsx?|jsx?)/.test(text)) fail(rel(abs), 'referência ao código-fonte (/src/...): build não processado');
  for (const m of text.matchAll(/\s(?:src|href)\s*=\s*(["'])(.*?)\1/gi)) checkLocalRef(abs, m[2], 'link');
  checkCsp(abs, text);
}

function checkCsp(abs, text) {
  const r = rel(abs);
  const meta = text.match(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i);
  const content = meta?.[0].match(/content=(["'])(.*?)\1/i)?.[2];
  if (!content) return fail(r, 'sem meta Content-Security-Policy');
  const dirs = new Map(content.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k.toLowerCase(), v]));
  const script = dirs.get('script-src') ?? dirs.get('default-src') ?? [];
  if (script.some((v) => /^'unsafe-(inline|eval)'$|^\*$|^https?:$|^data:$|^blob:$/i.test(v))) fail(r, 'CSP script-src permissiva demais');
  if (/<script(?![^>]*\ssrc=)[^>]*>\s*\S/i.test(text)) fail(r, 'script inline seria bloqueado pela CSP');
  if (!(dirs.get('connect-src') ?? []).includes('https://tiles.openfreemap.org')) warn(r, 'CSP connect-src sem https://tiles.openfreemap.org (mapa)');
  const worker = dirs.get('worker-src') ?? dirs.get('script-src') ?? dirs.get('default-src') ?? [];
  if (!worker.includes("'self'")) warn(r, "CSP worker-src sem 'self' (worker do mapa)");
  if (worker.includes('blob:')) warn(r, 'CSP worker-src com blob:, desnecessário com o worker CSP do MapLibre');
  if (!dirs.has('object-src') || !dirs.has('base-uri')) warn(r, 'CSP sem object-src/base-uri');
}

function checkCss(abs, text) {
  for (const m of text.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)) {
    if (!m[2].startsWith('data:')) checkLocalRef(abs, m[2], 'url() de CSS');
  }
}

function checkJs(abs, text) {
  for (const m of text.matchAll(/new URL\(\s*(["'`])([^"'`]+)\1\s*,\s*import\.meta\.url\s*\)/g)) checkLocalRef(abs, m[2], 'asset new URL()');
  for (const m of text.matchAll(/[#@]\s*sourceMappingURL=([^\s*]+)/g)) {
    const target = resolve(dirname(abs), m[1]);
    if (existsSync(target)) fail(rel(abs), `source map publicado: ${m[1]}`);
    else warn(rel(abs), `comentário sourceMappingURL para arquivo ausente (${m[1]}); sem vazamento, só 404 no devtools`);
  }
}

function checkManifest(abs, text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail(rel(abs), 'manifest inválido');
  }
  for (const key of ['start_url', 'scope', 'id']) {
    if (typeof data[key] === 'string') checkLocalRef(abs, data[key], `manifest.${key}`);
  }
  for (const icon of Array.isArray(data.icons) ? data.icons : []) {
    if (icon && typeof icon.src === 'string') checkLocalRef(abs, icon.src, 'manifest.icons.src');
  }
}

function main() {
  if (!existsSync(DIST) || !lstatSync(DIST).isDirectory()) {
    console.error(`check-dist: pasta não encontrada: ${DIST}. Rode o build antes.`);
    process.exit(1);
  }
  const files = walk(DIST);
  if (!existsSync(join(DIST, 'index.html'))) fail('index.html', 'ausente');

  let fontRefs = 0;
  let supabaseUrlFound = false;
  const expectedUrl = (process.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');

  for (const abs of files) {
    checkName(abs);
    const ext = extname(abs).toLowerCase();
    if (!TEXT_EXT.has(ext)) continue;
    const r = rel(abs);
    const text = readFileSync(abs, 'utf8');
    checkSecrets(r, text);
    if (ext === '.html') checkHtml(abs, text);
    if (ext === '.css') {
      checkCss(abs, text);
      fontRefs += (text.match(/url\([^)]*\.(?:ttf|woff2?|otf)/gi) ?? []).length;
    }
    if (ext === '.js' || ext === '.mjs') checkJs(abs, text);
    if (ext === '.webmanifest') checkManifest(abs, text);
    if (expectedUrl && text.includes(expectedUrl)) supabaseUrlFound = true;
  }

  if (fontRefs === 0) warn('assets/*.css', 'nenhuma fonte referenciada no CSS gerado');
  if (expectedUrl && !supabaseUrlFound) fail('dist', 'URL pública do Supabase não encontrada no bundle (build sem a configuração?)');

  for (const w of warnings) console.warn(`aviso  ${w}`);
  for (const e of errors) console.error(`ERRO   ${e}`);
  console.log(`check-dist: ${files.length} arquivos, ${fontRefs} refs de fonte, ${warnings.length} avisos, ${errors.length} erros.`);
  process.exit(errors.length ? 1 : 0);
}

main();
