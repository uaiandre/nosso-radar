import {describe, expect, it} from 'vitest';
import {readFileSync, existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';

const root = join(__dirname, '..');
const text = (p: string) => readFileSync(join(root, p), 'utf8');

// ---- Service worker, executado de verdade num sandbox com cache/fetch falsos ----
const SCOPE = 'https://radar.example/app/';

function loadWorker() {
  const listeners: Record<string, (e: any) => void> = {};
  const store = new Map<string, Response>();
  const puts: string[] = [];
  const added: string[][] = [];
  const caches = {
    open: async () => ({
      addAll: async (urls: string[]) => { added.push(urls); },
      put: async (req: Request, res: Response) => { puts.push(req.url); store.set(req.url, res); },
    }),
    keys: async () => ['nosso-radar-shell-v0', 'nosso-radar-shell-v1', 'outro-app'],
    delete: async (k: string) => { deleted.push(k); return true; },
    match: async (req: Request | string) => store.get(typeof req === 'string' ? req : req.url),
  };
  const deleted: string[] = [];
  let network: (req: Request) => Promise<Response> = async () => new Response('ok');
  const sandbox: any = {
    URL, Response, Request, Promise, Headers,
    caches,
    fetch: (req: Request) => network(req),
    self: {registration: {scope: SCOPE}, addEventListener: (t: string, cb: (e: any) => void) => { listeners[t] = cb; }},
  };
  vm.runInNewContext(text('public/sw.js'), sandbox);
  return {
    listeners, puts, added, deleted,
    setNetwork: (fn: typeof network) => { network = fn; },
    async fetchEvent(url: string, init: {method?: string; mode?: string; headers?: Record<string, string>} = {}) {
      const req: any = new Request(url, {method: init.method ?? 'GET', headers: init.headers});
      Object.defineProperty(req, 'mode', {value: init.mode ?? 'cors'});
      let responded: Promise<Response> | null = null;
      listeners.fetch({request: req, respondWith: (p: Promise<Response>) => { responded = Promise.resolve(p); }});
      return {handled: responded !== null, response: responded ? await responded : null};
    },
  };
}

describe('service worker (executado em sandbox)', () => {
  const allowed: Array<[string, string]> = [
    [SCOPE, 'navigate'], [SCOPE + 'index.html', 'navigate'],
    [SCOPE + 'assets/index-abc123.js', 'cors'], [SCOPE + 'fonts/Barlow-Regular.ttf', 'cors'],
    [SCOPE + 'icon.svg', 'no-cors'], [SCOPE + 'icon-192.png', 'no-cors'], [SCOPE + 'icon-512.png', 'no-cors'],
    [SCOPE + 'manifest.webmanifest', 'cors'], [SCOPE + 'cidade-sp.svg', 'no-cors'],
  ];
  it.each(allowed)('intercepta estático permitido %s', async (url, mode) => {
    const sw = loadWorker();
    expect((await sw.fetchEvent(url, {mode})).handled).toBe(true);
  });

  const refused: Array<[string, Record<string, any>]> = [
    ['https://abcdefgh.supabase.co/rest/v1/gifts?select=*', {}],
    ['https://abcdefgh.supabase.co/storage/v1/object/avatars/g/u/a.png', {}],
    ['https://abcdefgh.supabase.co/auth/v1/token', {}],
    ['https://radar.example/outra-pasta/assets/x.js', {}],
    [SCOPE + 'assets/x.js?token=1', {}],
    [SCOPE + 'index.html?code=pkce', {mode: 'navigate'}],
    [SCOPE + 'assets/x.js', {headers: {authorization: 'Bearer abc'}}],
    [SCOPE + 'assets/x.js', {method: 'POST'}],
    [SCOPE + 'backup.json', {}],
    [SCOPE + 'sw.js', {}],
    [SCOPE + 'sub/index.html', {mode: 'navigate'}],
    [SCOPE + 'avatars/x.png', {}],
    [SCOPE + 'assets/../backup.json', {}],
    ['https://tiles.openfreemap.org/planet/1/2/3.pbf', {}],
  ];
  it.each(refused)('NÃO intercepta %s', async (url, init) => {
    const sw = loadWorker();
    expect((await sw.fetchEvent(url, init)).handled).toBe(false);
    expect(sw.puts).toEqual([]);
  });

  it('só grava em cache respostas ok e same-origin (type basic)', async () => {
    const sw = loadWorker();
    const mk = (status: number, type: string) => { const r: any = new Response('x', {status: status}); Object.defineProperty(r, 'type', {value: type}); Object.defineProperty(r, 'ok', {value: status >= 200 && status < 300}); return r as Response; };
    for (const [status, type, expectPut] of [[200, 'basic', true], [500, 'basic', false], [200, 'opaque', false], [200, 'cors', false]] as const) {
      sw.puts.length = 0;
      sw.setNetwork(async () => mk(status, type));
      const out = await sw.fetchEvent(SCOPE + 'assets/a.js');
      await out.response;
      await new Promise(r => setTimeout(r, 0));
      expect(sw.puts.length > 0, `${status}/${type}`).toBe(expectPut);
    }
  });

  it('offline: serve do cache só o que foi guardado, senão erro de rede', async () => {
    const sw = loadWorker();
    sw.setNetwork(async () => { const response = new Response('ok'); Object.defineProperty(response, 'type', {value: 'basic'}); return response; });
    await (await sw.fetchEvent(SCOPE + 'assets/a.js')).response;
    await new Promise(r => setTimeout(r, 0));
    sw.setNetwork(async () => { throw new TypeError('offline'); });
    const hit = await sw.fetchEvent(SCOPE + 'assets/a.js');
    expect((await hit.response)!.status).toBe(200);
    const miss = await sw.fetchEvent(SCOPE + 'assets/outro.js');
    expect((await miss.response)!.type).toBe('error');
  });

  it('install pré-cacheia somente raiz e ícone; activate remove só caches antigos deste app', async () => {
    const sw = loadWorker();
    let installed: Promise<unknown> | undefined, activated: Promise<unknown> | undefined;
    sw.listeners.install({waitUntil: (p: Promise<unknown>) => { installed = p; }});
    sw.listeners.activate({waitUntil: (p: Promise<unknown>) => { activated = p; }});
    await installed; await activated;
    expect(sw.added).toEqual([[SCOPE, SCOPE + 'icon.svg']]);
    expect(sw.deleted).toEqual(['nosso-radar-shell-v0']);
  });

  it('fonte do SW não referencia API, supabase, storage nem sessão', () => {
    const executable = text('public/sw.js').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(executable).not.toMatch(/supabase|\/rest\/|\/auth\/|storage|localStorage|indexedDB|avatar|backup/i);
  });
});

// ---- CSP (index.html) ----
describe('CSP do index.html', () => {
  const html = text('index.html');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
  const dir = (name: string) => (csp.split(';').map(s => s.trim()).find(s => s.startsWith(name + ' ')) ?? '').split(/\s+/).slice(1);

  it('existe e tem as diretivas essenciais', () => {
    for (const d of ['default-src', 'script-src', 'worker-src', 'object-src', 'base-uri', 'form-action', 'connect-src', 'img-src']) expect(dir(d).length, d).toBeGreaterThan(0);
  });
  it('script-src e worker-src são só self (sem inline, eval, blob, curinga)', () => {
    expect(dir('script-src')).toEqual(["'self'"]);
    expect(dir('worker-src')).toEqual(["'self'"]);
    expect(csp).not.toMatch(/unsafe-eval|wasm-unsafe-eval/);
  });
  it('object-src none, base-uri self, sem curinga global', () => {
    expect(dir('object-src')).toEqual(["'none'"]);
    expect(dir('base-uri')).toEqual(["'self'"]);
    for (const d of ['default-src', 'script-src', 'connect-src', 'img-src', 'style-src', 'font-src']) {
      expect(dir(d), d).not.toContain('*');
      expect(dir(d), d).not.toContain('https:');
    }
  });
  it('sem frame-ancestors em meta (ignorado pelo navegador; deve ser documentado como limitação)', () => {
    expect(csp).not.toMatch(/frame-ancestors/);
  });
  it('index.html não tem script inline nem handlers inline', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    for (const s of scripts) { expect(s[1]).toMatch(/\bsrc=/); expect(s[2].trim()).toBe(''); }
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });
  it('connect-src não aponta para host Supabase real commitado (origem vem do build)', () => {
    for (const h of [...dir('connect-src'), ...dir('img-src')]) {
      if (h.includes('supabase.co')) expect(h).toMatch(/^(wss:\/\/|https:\/\/)\*\.supabase\.co$|^(wss:\/\/|https:\/\/)[a-z0-9-]+\.supabase\.co$/);
    }
  });
});

// ---- Manifest e ícones PNG ----
function pngSize(buf: Buffer) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 24 || !buf.subarray(0, 8).equals(sig) || buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  return {w: buf.readUInt32BE(16), h: buf.readUInt32BE(20)};
}

describe('manifest e ícones', () => {
  const manifest = JSON.parse(text('public/manifest.webmanifest'));
  it('start_url/scope/id relativos (funcionam em subpasta do Pages)', () => {
    for (const k of ['start_url', 'scope', 'id']) expect(String(manifest[k]), k).toMatch(/^\.\//);
  });
  it('todo ícone existe, é do tipo declarado e tem as dimensões declaradas', () => {
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(icon.src).not.toMatch(/^(\/|https?:|\.\.)/);
      const file = join(root, 'public', icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      if (icon.type === 'image/png') {
        const size = pngSize(readFileSync(file));
        expect(size, `${icon.src} não é PNG válido`).not.toBeNull();
        expect(`${size!.w}x${size!.h}`, icon.src).toBe(icon.sizes);
      } else if (icon.type === 'image/svg+xml') {
        expect(readFileSync(file, 'utf8')).toMatch(/<svg\b/);
      }
    }
  });
  it('existem PNGs 192 e 512 (requisito de instalabilidade)', () => {
    const sizes = manifest.icons.filter((i: any) => i.type === 'image/png').map((i: any) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  });
  it('ícones do manifest estão na whitelist do service worker', async () => {
    const sw = loadWorker();
    for (const icon of manifest.icons) expect((await sw.fetchEvent(SCOPE + icon.src, {mode: 'no-cors'})).handled, icon.src).toBe(true);
  });
});

// ---- Pacote publicável ----
describe('higiene do pacote', () => {
  it('publicação só é manual e bloqueada por unidades, SQL/RLS e scanner', () => {
    const workflow = text('.github/workflows/pages.yml');
    expect(workflow).toMatch(/workflow_dispatch:/);
    expect(workflow).not.toMatch(/^  (?:push|pull_request|schedule):/m);
    for (const gate of ['bun run test', 'node supabase/tests/rls.test.mjs', 'bun run build', 'node scripts/check-dist.mjs']) expect(workflow).toContain(gate);
    expect(workflow).toMatch(/path: dist\s/);
    expect(workflow).toMatch(/needs: build/);
    expect(workflow).toMatch(/persist-credentials: false/);
  });
  it('.gitignore protege segredos e artefatos privados', () => {
    const lines = text('.gitignore').split(/\r?\n/).map(l => l.trim());
    for (const l of ['.env', '.env.*', '!.env.example', 'node_modules/', 'dist/']) expect(lines, l).toContain(l);
  });
  it('.env.example não contém valores', () => {
    for (const line of text('.env.example').split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'))) expect(line).toMatch(/^[A-Z_]+=\s*$/);
  });
  it('public/ não contém backup, env nem dados', () => {
    const walk = (d: string): string[] => readdirSync(join(root, d), {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]);
    for (const f of walk('public')) expect(f).not.toMatch(/backup|\.json$|\.env|\.sql|\.csv|\.xlsx/i);
  });
  it('build não gera sourcemap', () => {
    expect(text('vite.config.ts')).toMatch(/sourcemap:\s*false/);
  });
});
