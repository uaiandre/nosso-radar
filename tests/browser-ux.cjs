'use strict';
/*
 * Synthetic browser UX test for the local Nosso Radar UX update (docs/ATUALIZACAO-UX.md).
 *
 *   bun tests/browser-ux.cjs --url=http://127.0.0.1:<porta>/ [--edge=<msedge.exe>] [--only=nome1,nome2] [--no-shots]
 *
 * Expects a preview build made with the fake env (VITE_SUPABASE_URL=https://radar-test.supabase.co,
 * key sb_publishable_radarSyntheticOnly123). Every Supabase call (auth, REST, realtime) is answered by the
 * in-memory MOCK of fixtures-browser.cjs seeded with synthetic UX data; nothing reaches a real project.
 * Every other non-preview request and websocket is blocked. Edge headless runs fresh contexts (no profile,
 * service workers blocked, downloads refused). Logins are synthetic mock accounts only.
 * Writes tests/browser-ux-report.json and tests/ux-screenshots/*.png only when executed.
 */
const fs = require('node:fs');
const path = require('node:path');
const F = require('./fixtures-browser.cjs');

const PLAYWRIGHT_INDEX = 'C:/Users/anmsants/.bun/install/cache/playwright@1.66.1@@@1/index.js';
const PLAYWRIGHT_CORE_FALLBACK = 'C:/Users/anmsants/.bun/install/cache/playwright-core@1.66.1@@@1/index.js';
const REPORT = path.join(__dirname, 'browser-ux-report.json');
const SHOTS = path.join(__dirname, 'ux-screenshots');
const UI_TIMEOUT = 15000;

function parseArgs(argv) {
  const out = {};
  for (const a of argv) { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); if (m) out[m[1]] = m[2] ?? true; }
  return out;
}
const args = parseArgs(process.argv.slice(2));
function previewOrigin(raw) {
  if (!raw || raw === true) throw new Error('Informe --url=<preview local>, ex.: --url=http://127.0.0.1:4173/');
  const u = new URL(raw);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('--url deve ser um preview http em 127.0.0.1/localhost.');
  return u;
}
let PREVIEW;
try { PREVIEW = previewOrigin(args.url); } catch (e) { console.error(e.message); process.exit(2); }
const ONLY = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const SHOTS_ON = !args['no-shots'];

function loadPlaywright() {
  try { return { pw: require(PLAYWRIGHT_INDEX), source: PLAYWRIGHT_INDEX }; }
  catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e;
    return { pw: require(PLAYWRIGHT_CORE_FALLBACK), source: `${PLAYWRIGHT_CORE_FALLBACK} (fallback)` };
  }
}

const backend = new F.MockBackend({ origin: F.SUPABASE_ORIGIN, key: F.PUBLISHABLE_KEY, seed: 'ux' });
const results = [], scenarios = [], pageErrors = [], blocked = [], blockedSockets = [], screenshots = [], notRun = [];
let current = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = UI_TIMEOUT, step = 100) {
  const end = Date.now() + ms; let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(step); }
  return fn();
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class CheckFailure extends Error {}
function check(name, condition, detail = '') {
  results.push({ scenario: current, name, passed: !!condition, detail: String(detail).slice(0, 600) });
  if (!condition) throw new CheckFailure(`[${current}] ${name}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`);
}
function info(name, detail) { results.push({ scenario: current, name: `${name} (informativo)`, passed: true, informational: true, detail: String(detail).slice(0, 600) }); }
async function scenario(name, fn) {
  if (ONLY && !ONLY.has(name)) { notRun.push(name); return; }
  current = name;
  const started = Date.now();
  const errorsBefore = pageErrors.length;
  try {
    await fn();
    const fresh = pageErrors.slice(errorsBefore);
    check('Sem erro JavaScript de página no cenário', fresh.length === 0, fresh.map((e) => e.message).join(' | '));
    scenarios.push({ name, executed: true, passed: true, ms: Date.now() - started });
  } catch (e) {
    if (!(e instanceof CheckFailure)) results.push({ scenario: name, name: 'Erro inesperado no cenário', passed: false, detail: String(e && e.stack || e).slice(0, 1500) });
    scenarios.push({ name, executed: true, passed: false, ms: Date.now() - started, error: String(e.message).slice(0, 500) });
    console.error(`FALHOU ${name}: ${e.message}`);
  } finally {
    backend.failNext = null;
    await cleanupModals();
  }
}
async function cleanupModals() {
  const pages = [typeof pageA !== 'undefined' && pageA, typeof pageB !== 'undefined' && pageB].filter(Boolean);
  const closers = ['Cancelar edição do evento', 'Fechar criação de evento', 'Fechar edição de lugar', 'Fechar evento'];
  for (const page of pages) {
    for (let i = 0; i < 4 && (await page.locator('dialog[open]').count().catch(() => 0)); i++) {
      const dlg = page.locator('dialog[open]').last();
      let clicked = false;
      for (const name of closers) {
        const b = dlg.getByRole('button', { name, exact: true });
        if (await b.count().catch(() => 0)) { await b.first().click({ timeout: 2000 }).catch(() => {}); clicked = true; break; }
      }
      if (!clicked) await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(150);
    }
  }
}

let browser;
const contexts = [];
async function newContext({ width = 1440, height = 1000, label = '' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo',
    serviceWorkers: 'block', acceptDownloads: false, permissions: [],
  });
  contexts.push(ctx);
  await ctx.clock.setFixedTime(new Date(F.FIXED_NOW));
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.origin === PREVIEW.origin) return route.continue();
    if (u.origin === backend.origin) return backend.handle(route);
    blocked.push({ scenario: current, ctx: label, origin: u.origin, path: u.pathname.slice(0, 120), type: route.request().resourceType() });
    return route.abort('blockedbyclient');
  });
  await ctx.routeWebSocket(() => true, (ws) => {
    const u = new URL(ws.url());
    if (u.host === backend.host && u.pathname.startsWith('/realtime/v1/')) return backend.attachSocket(ws);
    blockedSockets.push({ scenario: current, ctx: label, origin: `${u.protocol}//${u.host}`, path: u.pathname.slice(0, 120) });
    return ws.close({ code: 1008, reason: 'blocked by synthetic UX test' });
  });
  return ctx;
}
async function newPage(ctx, label) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push({ scenario: current, page: label, message: String(e.message).slice(0, 400) }));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame() && f.url() !== 'about:blank' && new URL(f.url()).origin !== PREVIEW.origin) {
      pageErrors.push({ scenario: current, page: label, message: `navegou para fora do preview: ${new URL(f.url()).origin}` });
    }
  });
  await page.goto(PREVIEW.href, { waitUntil: 'domcontentloaded' });
  return page;
}

const nav = (page, label) => page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name: label, exact: true });
const openDialog = (page) => page.locator('dialog[open]').last();
const syncText = async (page) => (await page.locator('.sync-bar').first().textContent().catch(() => '')) || '';
const READY = /Conectado ao nosso espaço|Dados carregados/;
async function login(page, user) {
  await page.getByRole('heading', { name: /BOM TER VOCÊ AQUI/ }).waitFor({ timeout: UI_TIMEOUT });
  await page.getByLabel('E-mail').fill(user.email);
  await page.getByLabel('Senha').fill(user.password);
  await page.getByRole('button', { name: 'Entrar no nosso radar' }).click();
  await page.getByRole('navigation', { name: 'Navegação principal' }).waitFor({ timeout: UI_TIMEOUT });
  await until(async () => READY.test(await syncText(page)));
}
async function storedToken(page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem('nosso-radar-auth');
    if (!raw) return null;
    try {
      const t = JSON.parse(raw).access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const p = JSON.parse(atob(t + '='.repeat((4 - (t.length % 4)) % 4)));
      return { sub: p.sub, synthetic: p.synthetic === true, email: p.email };
    } catch { return { sub: 'unparseable', synthetic: false }; }
  });
}
async function refreshUi(page) {
  await page.locator('.sync-bar').getByRole('button', { name: 'Atualizar' }).click();
  await until(async () => READY.test(await syncText(page)));
}
const bodyHas = async (page, text) => (await page.locator('body').innerText()).includes(text);
async function overflow(page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
    const off = [...document.querySelectorAll('body *')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > w + 1 && getComputedStyle(e).position !== 'fixed';
    }).slice(0, 6).map((e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\s+/).join('.') : ''));
    return { w, sw, off };
  });
}
async function noOverflow(page, label) {
  await sleep(250);
  const o = await overflow(page);
  check(`${label} sem overflow horizontal (${o.w}px)`, o.sw <= o.w + 1, JSON.stringify(o));
}
// Every control must be the topmost element at its own center: nothing overlaps it.
async function notCovered(page, selector, label) {
  const covered = await page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((el) => el.offsetParent !== null).map((el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return top && (el === top || el.contains(top) || top.contains(el) && top.tagName === 'LABEL') ? null : `${el.tagName.toLowerCase()}:${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)} coberto por ${top ? top.tagName.toLowerCase() + '.' + String(top.className).slice(0, 40) : 'nada'}`;
  }).filter(Boolean), selector);
  check(`${label}: controles sem sobreposição`, covered.length === 0, covered.join(' | '));
}
async function shot(page, name) {
  if (!SHOTS_ON) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled' }).then(() => screenshots.push({ scenario: current, file: path.relative(__dirname, file) }))
    .catch((e) => info(`Screenshot ${name} falhou`, e.message));
}

const U = F.UX, IDS = F.IDS;
const item = (id) => backend.db.shopping_items.find((i) => i.id === id);
const eventRow = (id) => backend.db.events.find((e) => e.id === id);
const writesSince = (n, table, method) => backend.writes.slice(n).filter((w) => w.table === table && (!method || w.method === method));
const snapshotItem = (id) => { const r = item(id); return r && { ...r }; };
const SELECT_RE = (name) => new RegExp(`^(Levar nesta ida|Selecionar|Separar|Incluir|Nesta ida)\\b.*${esc(name)}`, 'i');
const visibleCount = async (loc) => { let n = 0; for (const el of await loc.all()) if (await el.isVisible()) n++; return n; };
let ctxA, ctxB, pageA, pageB, shoppingTotal = 0;

function assertOnlySelectionWrite(before, id, value, wantAuthor, snap) {
  const posts = writesSince(before, 'shopping_items', 'POST');
  check('Nenhum INSERT em shopping_items (sem duplicar lembrete)', posts.length === 0, JSON.stringify(posts));
  const patches = writesSince(before, 'shopping_items', 'PATCH').filter((w) => w.ids.includes(id));
  check('UPDATE do mesmo registro só com trip_event_id', patches.length >= 1 && patches.every((w) => w.keys.join() === 'trip_event_id'), JSON.stringify(patches));
  const now = item(id);
  check('Mesmo ID com trip_event_id esperado', now && now.trip_event_id === value, JSON.stringify(now && { trip: now.trip_event_id }));
  check('Autor (quem pediu) preservado', now.author_id === wantAuthor, now.author_id);
  check('Nome/quantidade/nota/bought/event_id/categoria preservados',
    ['name', 'qty', 'note', 'bought', 'event_id', 'category', 'group_id', 'created_at'].every((k) => now[k] === snap[k]), JSON.stringify({ before: snap, now }));
  check('Total de itens inalterado', backend.db.shopping_items.length === shoppingTotal, `${backend.db.shopping_items.length} vs ${shoppingTotal}`);
}
async function goShopping(page) {
  await nav(page, 'Compras').click();
  await page.getByRole('heading', { name: 'LEMBREI DA GENTE.' }).waitFor({ timeout: UI_TIMEOUT });
}
const tripSection = (page) => page.locator('section[aria-labelledby="sec-market-trips-title"]');
const tripRow = (page, name) => tripSection(page).locator('li.sec-shop-row', { hasText: name });
const reminderRow = (page, name) => page.locator('section[aria-labelledby="sec-loose-title"] .sec-category-mercado li.sec-shop-row', { hasText: name });
const stalledRow = (page, name) => page.locator('section.sec-stalled li.sec-shop-row', { hasText: name });
async function openEventFromRadar(page, title) {
  await nav(page, 'Radar').click();
  await page.getByRole('heading', { name: 'NO NOSSO RADAR' }).waitFor({ timeout: UI_TIMEOUT });
  const more = page.locator('button[aria-controls="home-event-list"][aria-expanded="false"]');
  if (await more.count()) await more.first().click();
  const btn = page.locator('.home-event-open', { hasText: title })
    .or(page.locator('#free-ideas article, #free-ideas li', { hasText: title }).getByRole('button', { name: /Ver evento/ })).first();
  await btn.waitFor({ timeout: UI_TIMEOUT });
  await btn.click();
  const dlg = openDialog(page);
  await dlg.getByRole('heading', { name: title }).first().waitFor({ timeout: UI_TIMEOUT });
  return dlg;
}
async function closeEvent(page) {
  const dlg = openDialog(page);
  if (await dlg.count()) await dlg.getByRole('button', { name: 'Fechar evento' }).click().catch(() => {});
  await until(async () => (await page.locator('dialog[open]').count()) === 0, 5000);
}

// ---------- scenarios ----------
async function scenariosSession() {
  await scenario('sessao-sintetica-duas-contas', async () => {
    ctxA = await newContext({ label: 'A' });
    pageA = await newPage(ctxA, 'A');
    await login(pageA, F.USERS.a);
    ctxB = await newContext({ label: 'B' });
    pageB = await newPage(ctxB, 'B');
    await login(pageB, F.USERS.b);
    const ta = await storedToken(pageA), tb = await storedToken(pageB);
    check('Contexto A só tem sessão sintética da conta A', ta && ta.sub === IDS.userA && ta.synthetic && /@example\.test$/.test(ta.email), JSON.stringify(ta));
    check('Contexto B só tem sessão sintética da conta B', tb && tb.sub === IDS.userB && tb.synthetic, JSON.stringify(tb));
    check('Build usa só a chave publishable sintética', backend.badKeys.length === 0, backend.badKeys.join(','));
    check('Dados de outro grupo não aparecem', !(await bodyHas(pageA, F.TEXT.otherGroupPlace)));
    shoppingTotal = backend.db.shopping_items.length;
  });
}

async function scenariosMarket() {
  await scenario('mercado-selecionar-lembrete-update', async () => {
    await goShopping(pageA);
    check('Grupo Mercado aberto, Casa recolhido', await pageA.locator('details.sec-category-mercado').evaluate((d) => d.open)
      && !(await pageA.locator('details.sec-category-casa').evaluate((d) => d.open)));
    check('Lembrete de Casa fica recolhido', !(await pageA.getByText(U.reminderCasa).first().isVisible()));
    check('Ida ativa pré-selecionada (única)', (await pageA.locator('.sec-trip-picker select').inputValue()) === IDS.uxTrip);
    check('Ida já feita não é oferecida', !(await pageA.locator('.sec-trip-picker select').innerText()).includes(U.tripDone));
    check('Lembrete da B mostra "Pedido por Pessoa B"', /Pedido por Pessoa B/.test(await reminderRow(pageA, U.reminderB).innerText()));
    await shot(pageA, 'mercado-antes-1440');
    const before = backend.writes.length, snap = snapshotItem(IDS.uxReminderB);
    await pageA.getByRole('button', { name: `Levar nesta ida: ${U.reminderB}` }).click();
    await until(() => item(IDS.uxReminderB).trip_event_id === IDS.uxTrip);
    assertOnlySelectionWrite(before, IDS.uxReminderB, IDS.uxTrip, IDS.userB, snap);
    await tripRow(pageA, U.reminderB).waitFor({ timeout: UI_TIMEOUT });
    check('Item aparece uma vez na ida com autor B', (await tripRow(pageA, U.reminderB).count()) === 1 && /Pedido por Pessoa B/.test(await tripRow(pageA, U.reminderB).innerText()));
    check('Item sai dos lembretes livres (sem duplicar na tela)', (await reminderRow(pageA, U.reminderB).count()) === 0);
    check('Nome aparece uma única vez na página', (await pageA.locator('li.sec-shop-row', { hasText: U.reminderB }).count()) === 1);
    check('Aviso confirma que o pedido continua da B', /continua sendo de Pessoa B/.test(await pageA.locator('p.notice[role="status"]').innerText()));
    check('Item só desta ida (event_id) continua na ida', (await tripRow(pageA, U.tripOnlyItem).count()) === 1);
    await shot(pageA, 'mercado-selecionado-1440');
  });

  await scenario('mercado-erro-servidor-nao-altera', async () => {
    const snap = snapshotItem(IDS.uxReminderB2);
    backend.failNext = { table: 'shopping_items', method: 'PATCH', status: 400, code: '23514' };
    await pageA.getByRole('button', { name: `Levar nesta ida: ${U.reminderB2}` }).click();
    const alert = pageA.locator('.app-alert[role="alert"]');
    check('Erro do servidor aparece em alerta', !!(await until(async () => (await alert.count()) > 0 && (await alert.isVisible()))), await pageA.locator('[role="alert"]').allInnerTexts().then((t) => t.join(' | ')));
    const now = item(IDS.uxReminderB2);
    check('Lembrete intocado após erro', now.trip_event_id === null && now.version === snap.version);
    check('Lembrete continua nos lembretes do Mercado', (await reminderRow(pageA, U.reminderB2).count()) === 1);
    await shot(pageA, 'mercado-erro-1440');
    await alert.getByRole('button', { name: 'Fechar aviso' }).click().catch(() => {});
    backend.failNext = null;
  });

  await scenario('mercado-ainda-faltam-ida-inativa', async () => {
    const sec = pageA.locator('section.sec-stalled');
    check('Seção "Ainda faltam comprar" visível', await sec.isVisible() && /Ainda faltam comprar/.test(await sec.innerText()));
    check('Pedido de ida encerrada aparece com autor B', /Pedido por Pessoa B/.test(await stalledRow(pageA, U.stalled).innerText()));
    await shot(pageA, 'mercado-ainda-faltam-1440');
    const before = backend.writes.length, snap = snapshotItem(IDS.uxStalled);
    await stalledRow(pageA, U.stalled).getByRole('button', { name: `Tirar da ida: ${U.stalled}` }).click();
    await until(() => item(IDS.uxStalled).trip_event_id === null);
    assertOnlySelectionWrite(before, IDS.uxStalled, null, IDS.userB, snap);
    await reminderRow(pageA, U.stalled).waitFor({ timeout: UI_TIMEOUT });
    check('Volta para lembretes do Mercado e some de "Ainda faltam"', (await stalledRow(pageA, U.stalled).count()) === 0);
  });

  await scenario('mercado-autor-ambos', async () => {
    await goShopping(pageB);
    await refreshUi(pageB);
    await tripRow(pageB, U.reminderB).waitFor({ timeout: UI_TIMEOUT });
    check('B vê na ida o próprio pedido selecionado por A', /Pedido por Pessoa B/.test(await tripRow(pageB, U.reminderB).innerText()));
    check('B vê lembrete da A como "Pedido por Pessoa A"', /Pedido por Pessoa A/.test(await reminderRow(pageB, U.reminderA).innerText()));
    const before = backend.writes.length, snap = snapshotItem(IDS.uxReminderA);
    await pageB.getByRole('button', { name: `Levar nesta ida: ${U.reminderA}` }).click();
    await until(() => item(IDS.uxReminderA).trip_event_id === IDS.uxTrip);
    assertOnlySelectionWrite(before, IDS.uxReminderA, IDS.uxTrip, IDS.userA, snap);
    await tripRow(pageB, U.reminderA).waitFor({ timeout: UI_TIMEOUT });
    check('Seleção feita por B mantém "Pedido por Pessoa A"', /Pedido por Pessoa A/.test(await tripRow(pageB, U.reminderA).innerText()));
    await refreshUi(pageA);
    await tripRow(pageA, U.reminderA).waitFor({ timeout: UI_TIMEOUT });
    check('A vê os dois autores na mesma ida', /Pedido por Pessoa A/.test(await tripRow(pageA, U.reminderA).innerText()) && /Pedido por Pessoa B/.test(await tripRow(pageA, U.reminderB).innerText()));
  });

  await scenario('mercado-comprado-desfazer', async () => {
    const v = item(IDS.uxReminderA).version;
    await tripRow(pageA, U.reminderA).getByRole('button', { name: `Marcar comprado: ${U.reminderA}` }).click();
    const bought = await until(() => item(IDS.uxReminderA).bought === true && item(IDS.uxReminderA));
    check('Comprado grava bought=true e mantém seleção/autor', bought && bought.trip_event_id === IDS.uxTrip && bought.author_id === IDS.userA && bought.version === v + 1, JSON.stringify(bought));
    const undo = pageA.locator('.sec-toast').getByRole('button', { name: 'Desfazer' });
    await undo.waitFor({ timeout: UI_TIMEOUT });
    await shot(pageA, 'mercado-comprado-toast-1440');
    await undo.click();
    const back = await until(() => item(IDS.uxReminderA).bought === false && item(IDS.uxReminderA));
    check('Desfazer volta bought=false sem soltar da ida', back && back.trip_event_id === IDS.uxTrip && back.author_id === IDS.userA && back.version === v + 2, JSON.stringify(back));
    await tripRow(pageA, U.reminderA).waitFor({ timeout: UI_TIMEOUT });
    check('Item volta para a ida na tela', (await tripRow(pageA, U.reminderA).count()) === 1);
    check('Sem INSERT/DELETE de itens', backend.db.shopping_items.length === shoppingTotal);
  });

  await scenario('mercado-soltar-preserva-item-e-pendentes', async () => {
    const before = backend.writes.length, snap = snapshotItem(IDS.uxReminderB), other = snapshotItem(IDS.uxReminderA);
    await pageA.getByRole('button', { name: `Tirar da ida: ${U.reminderB}` }).click();
    await until(() => item(IDS.uxReminderB).trip_event_id === null);
    assertOnlySelectionWrite(before, IDS.uxReminderB, null, IDS.userB, snap);
    await reminderRow(pageA, U.reminderB).waitFor({ timeout: UI_TIMEOUT });
    check('Lembrete volta ao grupo Mercado, não excluído', (await reminderRow(pageA, U.reminderB).count()) === 1 && (await tripRow(pageA, U.reminderB).count()) === 0);
    check('Aviso diz que voltou sem ser excluído', /sem ser excluído/.test(await pageA.locator('p.notice[role="status"]').innerText()));
    const a = item(IDS.uxReminderA);
    check('Outro pendente da ida intocado', a.trip_event_id === IDS.uxTrip && a.version === other.version && a.bought === false);
    check('Pendente livre intocado', item(IDS.uxReminderB2).trip_event_id === null && item(IDS.uxReminderB2).version === 1);
    check('Nenhum DELETE de itens', writesSince(before, 'shopping_items', 'DELETE').length === 0);
  });

  await scenario('evento-mercado-selecionar-lembretes', async () => {
    await tripSection(pageA).locator('details.sec-trip', { hasText: U.trip }).getByRole('button', { name: /Abrir evento/ }).click();
    const dlg = openDialog(pageA);
    await dlg.getByRole('heading', { name: U.trip }).first().waitFor({ timeout: UI_TIMEOUT });
    const select = dlg.getByRole('button', { name: SELECT_RE(U.reminderB2) });
    const opener = dlg.locator('summary', { hasText: /lembretes/i }).first();
    if (!(await visibleCount(select)) && (await opener.count())) await opener.click();
    await shot(pageA, 'evento-mercado-1440');
    check('Evento Mercado oferece separar lembrete do Mercado', (await visibleCount(select)) >= 1, `botões: ${(await dlg.getByRole('button').allInnerTexts()).join(' | ').slice(0, 400)}`);
    check('Evento não oferece lembrete de Casa', (await dlg.getByRole('button', { name: SELECT_RE(U.reminderCasa) }).count()) === 0);
    const before = backend.writes.length, snap = snapshotItem(IDS.uxReminderB2);
    await select.first().click();
    await until(() => item(IDS.uxReminderB2).trip_event_id === IDS.uxTrip);
    assertOnlySelectionWrite(before, IDS.uxReminderB2, IDS.uxTrip, IDS.userB, snap);
    check('Evento mostra item separado com autor B', !!(await until(async () => /pedido por Pessoa B/i.test(await dlg.locator('li', { hasText: U.reminderB2 }).first().innerText().catch(() => '')))));
    check('Evento Mercado não foi alterado ao separar', writesSince(before, 'events').length === 0);
    await closeEvent(pageA);
  });
}

async function scenariosEvents() {
  await scenario('atividades-multiplas-preserva-niche', async () => {
    const base = { ...eventRow(IDS.uxMulti), niche: { ...eventRow(IDS.uxMulti).niche } };
    let dlg = await openEventFromRadar(pageA, U.multi);
    await dlg.getByRole('button', { name: 'Editar evento' }).click();
    dlg = openDialog(pageA);
    const fset = dlg.locator('fieldset', { has: pageA.locator('legend', { hasText: 'Atividades opcionais' }) });
    await fset.waitFor({ timeout: UI_TIMEOUT });
    await fset.getByLabel('Caminhar', { exact: true }).check();
    await fset.getByLabel('Piquenique', { exact: true }).check();
    await fset.getByLabel('Outra atividade').fill('Sorvete sintético, caminhar');
    await fset.getByRole('button', { name: 'Adicionar atividade' }).click();
    await shot(pageA, 'evento-atividades-1440');
    const before = backend.writes.length;
    await dlg.getByRole('button', { name: 'Salvar alterações' }).click();
    const saved = await until(() => { const e = eventRow(IDS.uxMulti); return e.version > base.version && e; });
    check('Evento salvo (mesmo ID, nova versão)', saved && saved.id === base.id && saved.version === base.version + 1);
    const acts = (saved.niche.activities || '').split(',').map((s) => s.trim());
    check('Várias atividades em niche.activities, sem duplicar normalizado', acts.length === 3 && acts.includes('Caminhar') && acts.includes('Piquenique') && acts.includes('Sorvete sintético'), saved.niche.activities);
    check('activities ≤300 caracteres', [...saved.niche.activities].length <= 300);
    check('Chave de niche não editada preservada', saved.niche[U.preservedNicheKey] === U.preservedNicheValue, JSON.stringify(saved.niche));
    check('Campo de nicho existente preservado', saved.niche.activity === base.niche.activity, JSON.stringify(saved.niche));
    check(`niche com até ${F.NICHE_MAX_KEYS} chaves`, Object.keys(saved.niche).length <= F.NICHE_MAX_KEYS);
    check('Status, lugar e autor preservados', saved.status === base.status && saved.place_id === base.place_id && saved.author_id === base.author_id);
    check('Sem troca de status', !backend.statusChanges.some((s) => s.id === base.id));
    check('Conversa e Topo preservados', backend.db.event_comments.some((c) => c.id === IDS.uxCommentMulti && c.event_id === base.id)
      && backend.db.interests.some((i) => i.event_id === base.id && i.user_id === IDS.userB));
    check('Uma escrita em events, sem INSERT', writesSince(before, 'events', 'PATCH').length === 1 && writesSince(before, 'events', 'POST').length === 0, JSON.stringify(writesSince(before, 'events')));
    const editorGone = await until(async () => (await pageA.locator('dialog[open] button[aria-label="Cancelar edição do evento"]').count()) === 0
      && (await pageA.locator('dialog[open] #detail-title', { hasText: U.multi }).count()) === 1);
    check('Editor fecha e detalhe do evento volta após salvar', editorGone, await pageA.locator('dialog[open]').last().innerText().catch(() => '').then((t) => t.slice(0, 300)));
    dlg = pageA.locator('dialog[open]', { has: pageA.locator('#detail-title', { hasText: U.multi }) }).last();
    await until(async () => /Piquenique/.test(await dlg.innerText().catch(() => '')));
    const txt = await dlg.innerText();
    check('Detalhe mostra as atividades', /Caminhar/.test(txt) && /Piquenique/.test(txt) && /Sorvete sintético/.test(txt), txt.slice(0, 300));
    const placeLink = dlg.locator('button.place-link', { hasText: `Ver ${U.placeParque} no radar` });
    check('Detalhe destaca o lugar vinculado', (await placeLink.count()) === 1, `place_id=${saved.place_id}; texto=${txt.slice(0, 400)}`);
    check('Conversa do evento continua', /CONVERSA DO EVENTO/.test(txt) && txt.includes(U.multiComment));
    await closeEvent(pageA);
  });

  await scenario('passeio-detalhes-recolhidos-sem-lista-custo', async () => {
    const dlg = await openEventFromRadar(pageA, U.passeio);
    await shot(pageA, 'passeio-detalhe-1440');
    check('Sem lista visível no passeio sem lista', (await visibleCount(dlg.getByRole('heading', { name: /LISTA|LANCHES/ }))) === 0);
    const txt = await dlg.innerText();
    check('Sem custo visível no passeio sem custo', !/R\$|Custo estimado:|Orçamento/i.test(txt), txt.slice(0, 300));
    check('Sem almoço forçado', !/Almoço/.test(txt));
    const before = backend.writes.length;
    await dlg.getByRole('button', { name: 'Editar evento' }).click();
    const ed = openDialog(pageA);
    await ed.locator('input[name="title"]').waitFor({ timeout: UI_TIMEOUT });
    const closed = await ed.locator('details').evaluateAll((ds) => ds.filter((d) => !d.open).map((d) => d.querySelector('summary')?.textContent?.trim() || ''));
    check('Custo recolhido no editor', closed.some((t) => /Custo/.test(t)), JSON.stringify(closed));
    check('Opcionais recolhidos no editor', closed.some((t) => /opcional/i.test(t)), JSON.stringify(closed));
    check('Campo de custo invisível até abrir', !(await ed.locator('input[name="cost"]').first().isVisible().catch(() => false)));
    const hasList = ed.locator('input[name="has_list"]');
    check('Lista opt-in: existe acesso, desmarcada e recolhida', !(await hasList.count()) || (!(await hasList.isChecked()) && !(await hasList.isVisible())), `count=${await hasList.count()}`);
    info('Acesso à lista opt-in no editor do passeio', (await hasList.count()) ? 'presente (recolhido)' : 'ausente');
    await shot(pageA, 'passeio-editor-1440');
    await ed.getByRole('button', { name: 'Cancelar edição do evento' }).click();
    check('Abrir e cancelar não grava nada', writesSince(before, 'events').length === 0);
    await closeEvent(pageA);
  });
}

const searchBox = (page) => page.getByLabel('Buscar lugar');
const listItem = (page, title) => page.locator('#place-list .place-list-item', { hasText: title });
const groupBtn = (page, g) => page.locator('.place-groups').getByRole('button', { name: new RegExp(`^${esc(g)}\\s*\\d*$`) });
async function showAll(page) {
  const t = page.locator('.place-list-toggle[aria-expanded="false"]');
  if (await t.count()) await t.click();
}
async function listIs(page, want, not) {
  return until(async () => {
    await showAll(page);
    for (const t of want) if ((await listItem(page, t).count()) !== 1) return false;
    for (const t of not) if ((await listItem(page, t).count()) !== 0) return false;
    return true;
  }, 5000);
}
const listText = async (page) => (await page.locator('#place-list').innerText().catch(() => '')).slice(0, 300);

async function scenariosPlaces() {
  const placeTitle = 'Galpão Multiuso Sintético';
  await scenario('multiuso-salvar-e-busca-normalizada', async () => {
    await nav(pageA, 'Radar').click();
    await pageA.getByRole('heading', { name: 'NO NOSSO RADAR' }).waitFor({ timeout: UI_TIMEOUT });
    await pageA.getByRole('button', { name: 'Adicionar lugar', exact: true }).first().click();
    const dlg = openDialog(pageA);
    await dlg.locator('input[name="title"]').fill(placeTitle);
    const types = await dlg.locator('select[name="type"] option').evaluateAll((os) => os.map((o) => o.value));
    check('Tipos multiuso e hospedagem disponíveis', types.includes('multiuso') && types.includes('hospedagem'), types.join(','));
    await dlg.locator('select[name="type"]').selectOption('multiuso');
    await dlg.locator('input[name="category-new"]').fill('  shopping ,  DAY   use, cafe , Shopping');
    await dlg.locator('.category-add').getByRole('button', { name: 'Adicionar' }).click();
    const chips = await dlg.locator('.category-chips li').allInnerTexts();
    info('Chips de categoria', chips.join(' | '));
    await shot(pageA, 'lugar-multiuso-editor-1440');
    await dlg.getByRole('button', { name: 'Adicionar lugar', exact: true }).click();
    const p = await until(() => backend.db.places.find((x) => x.title === placeTitle));
    check('Lugar multiuso gravado', p && p.type === 'multiuso' && p.author_id === IDS.userA, JSON.stringify(p && { type: p.type }));
    check('Categorias normalizadas e sem duplicar', p && JSON.stringify(p.categories) === JSON.stringify(['Shopping', 'Day use', 'Café']), JSON.stringify(p && p.categories));
    await until(async () => (await pageA.locator('dialog[open]').count()) === 0);
    const box = searchBox(pageA);
    await box.waitFor({ timeout: UI_TIMEOUT });
    for (const [q, want, not] of [['DAY  USE', [placeTitle, U.placeMultiuso], [U.placeParque, U.placeCafe]], ['cafe', [U.placeCafe, placeTitle], [U.placeHospedagem]], ['ARVORES', [U.placeParque], [U.placeMultiuso]]]) {
      await box.fill(q);
      check(`Busca "${q}" ignora caixa/acentos/espaços`, await listIs(pageA, want, not), await listText(pageA));
    }
    await shot(pageA, 'radar-busca-1440');
    await box.fill('');
  });

  await scenario('lugar-legado-troca-tipo-preserva-metadados', async () => {
    const base = { ...backend.db.places.find((x) => x.id === IDS.uxPlaceLegacy) };
    await searchBox(pageA).fill('legado sintetico 9050');
    await listItem(pageA, U.placeLegacy).click();
    await pageA.getByRole('button', { name: 'Editar ou excluir lugar' }).click();
    const dlg = openDialog(pageA);
    await dlg.locator('select[name="type"]').selectOption('multiuso');
    await shot(pageA, 'lugar-legado-multiuso-1440');
    const before = backend.writes.length;
    await dlg.getByRole('button', { name: 'Atualizar lugar' }).click();
    const now = await until(() => { const r = backend.db.places.find((x) => x.id === IDS.uxPlaceLegacy); return r.version > base.version && r; });
    check('Tipo trocado para multiuso (mesmo ID, legacy_id e autor)', now && now.type === 'multiuso' && now.legacy_id === 9050 && now.author_id === IDS.userB, JSON.stringify(now && { type: now.type }));
    check('custo/cost_kind/cuisine/vegan preservados', now.cost === base.cost && now.cost_kind === base.cost_kind && now.cuisine === base.cuisine && now.vegan === base.vegan,
      JSON.stringify({ before: [base.cost, base.cost_kind, base.cuisine, base.vegan], now: [now.cost, now.cost_kind, now.cuisine, now.vegan] }));
    check('Endereço, coordenadas e categorias preservados', now.address === base.address && now.lat === base.lat && now.lng === base.lng && JSON.stringify(now.categories) === JSON.stringify(base.categories));
    const patch = writesSince(before, 'places', 'PATCH');
    check('Uma única escrita de lugar, sem INSERT', patch.length === 1 && writesSince(before, 'places', 'POST').length === 0, JSON.stringify(patch));
    info('Campos enviados no UPDATE', patch.map((w) => w.keys.join(',')).join(' | '));
    await until(async () => (await pageA.locator('dialog[open]').count()) === 0);
    await searchBox(pageA).fill('');
  });

  await scenario('filtros-mapa-e-lugares-sobrepostos', async () => {
    const ctx = await newContext({ label: 'filtros' });
    const page = await newPage(ctx, 'filtros');
    await login(page, F.USERS.a);
    await page.getByRole('heading', { name: 'NO NOSSO RADAR' }).waitFor({ timeout: UI_TIMEOUT });
    const regions = await page.locator('select').evaluateAll((ss) => ss.map((s) => [...s.options].map((o) => o.textContent.trim())));
    check('Sem seletor de quatro regiões fixas', !regions.some((o) => ['Osasco', 'ABC', 'Guarulhos'].every((r) => o.includes(r))), JSON.stringify(regions));
    check('Filtros do mapa começam recolhidos', !(await page.locator('details.radar-filters').evaluate((d) => d.open)));
    const missing = [];
    for (const g of ['Comer', 'Cultura', 'Ar livre', 'Multiuso', 'Viagens']) if ((await groupBtn(page, g).count()) !== 1) missing.push(g);
    check('Grupos Comer/Cultura/Ar livre/Multiuso/Viagens', missing.length === 0, missing.join(','));
    const markers = page.locator('.radar-map-host [aria-label^="Abrir lugar:"]');
    const markersOn = await until(async () => (await markers.count()) > 0, 6000);
    info('Mapa renderizou marcadores', markersOn ? await markers.count() : 'não (WebGL/tiles indisponíveis); filtros checados pela lista');
    if (markersOn) {
      const parque = page.locator(`.radar-map-host [aria-label^="Abrir lugar: ${U.placeParque}"]`);
      check('Pin mostra contador de eventos ativos', /1 evento ativo/.test(await parque.getAttribute('aria-label')) && (await parque.locator('.radar-event-count').innerText()) === '1');
      check('Pin mostra autor', /adicionado por Pessoa B/.test(await parque.getAttribute('aria-label')));
    }
    check('Lista mostra contador de eventos do lugar', /1 evento ativo/.test(await listItem(page, U.placeParque).innerText()));
    for (const [g, want, not] of [['Multiuso', [U.placeMultiuso], [U.placeParque, U.placeHospedagem, U.placeCafe]], ['Viagens', [U.placeHospedagem], [U.placeMultiuso]], ['Comer', [U.placeCafe], [U.placeParque]], ['Ar livre', [U.placeParque], [U.placeCafe]]]) {
      await groupBtn(page, g).click();
      check(`Grupo ${g} filtra a lista`, await listIs(page, want, not), await listText(page));
      check(`Grupo ${g} marcado como ativo`, (await groupBtn(page, g).getAttribute('aria-pressed')) === 'true');
      if (g === 'Multiuso') await shot(page, 'radar-grupo-multiuso-1440');
    }
    await page.locator('.place-groups').getByRole('button', { name: 'Todos' }).click();
    await page.locator('details.radar-filters > summary').click();
    await page.locator('details.radar-filters').getByLabel('Tipo de lugar').selectOption('multiuso');
    check('Filtro do mapa (tipo) filtra a lista', await listIs(page, [U.placeMultiuso], [U.placeParque, U.placeCafe]), await listText(page));
    check('Resumo mostra filtro ativo', /1 ativo/.test(await page.locator('details.radar-filters > summary').innerText()));
    if (markersOn) check('Filtro do mapa (tipo) filtra os pins', await until(async () => (await page.locator(`.radar-map-host [aria-label^="Abrir lugar: ${U.placeMultiuso}"]`).count()) === 1
      && (await page.locator(`.radar-map-host [aria-label^="Abrir lugar: ${U.placeParque}"]`).count()) === 0, 5000));
    await groupBtn(page, 'Ar livre').click();
    check('Filtro do mapa + grupo sobrepostos: Ar livre ∩ multiuso vazio', !!(await until(async () => /NENHUM LUGAR NESTE FILTRO/.test(await page.locator('#place-list').innerText()), 5000)));
    await groupBtn(page, 'Multiuso').click();
    await searchBox(page).fill('day use');
    check('Filtro + grupo + busca sobrepostos', await listIs(page, [U.placeMultiuso], [U.placeParque]), await listText(page));
    await notCovered(page, 'details.radar-filters select, .place-groups button, .place-search input', 'Filtros desktop');
    await shot(page, 'radar-filtros-sobrepostos-1440');
    await page.getByRole('button', { name: 'Limpar filtros' }).click();
    await searchBox(page).fill('');
    await page.locator('.place-groups').getByRole('button', { name: 'Todos' }).click();
    check('Limpar volta a lista completa', await listIs(page, [U.placeMultiuso, U.placeParque, U.placeCafe, U.placeHospedagem, U.placeLegacy], []), await listText(page));
    await ctx.close();
  });
}

async function scenariosGifts() {
  await scenario('presentes-privados', async () => {
    await nav(pageA, 'Presentes').click();
    await pageA.getByRole('heading', { name: 'CADERNO DE IDEIAS.' }).waitFor({ timeout: UI_TIMEOUT });
    const idea1 = 'Ideia sintética privada da A 1', idea2 = 'Ideia sintética privada da A 2';
    for (const [recipient, idea] of [['Pessoa B', idea1], ['  pessoa   b ', idea2]]) {
      const form = pageA.locator('details.sec-card', { has: pageA.locator('form') }).first();
      if (!(await form.evaluate((d) => d.open))) await form.locator('summary').first().click();
      await pageA.getByLabel('Para quem').fill(recipient);
      await pageA.getByLabel('Ideia', { exact: true }).fill(idea);
      await pageA.getByRole('button', { name: 'Guardar ideia' }).click();
      await until(() => backend.db.gifts.find((g) => g.idea === idea));
      // The form resets only after the save round-trip; filling earlier would be wiped.
      await until(async () => (await pageA.getByLabel('Ideia', { exact: true }).inputValue().catch(() => '')) === '' || !(await pageA.getByLabel('Ideia', { exact: true }).isVisible()));
      await pageA.getByRole('button', { name: 'Guardar ideia' }).waitFor({ timeout: UI_TIMEOUT }).catch(() => {});
    }
    const mine = backend.db.gifts.filter((g) => g.owner_id === IDS.userA);
    check('Presentes de A gravados com owner A', mine.length === 2 && mine.every((g) => g.group_id === IDS.groupCouple));
    info('Destinatários gravados', mine.map((g) => JSON.stringify(g.recipient)).join(', '));
    await until(async () => (await pageA.locator('.sec-gift-group').count()) > 0);
    const heads = await pageA.locator('.sec-gift-group h2').allInnerTexts();
    check('Destinatário com nome consistente (um grupo com 2)', heads.filter((h) => /pessoa\s+b/i.test(h)).length === 1 && heads.some((h) => /\(2\)/.test(h)), heads.join(' | '));
    const listA = await pageA.locator('#sec-gift-recipients option').evaluateAll((os) => os.map((o) => o.value));
    check('Sugestões de A não vazam destinatário da B', !listA.includes(U.recipientB), listA.join(','));
    check('A não vê presentes da B', !(await bodyHas(pageA, F.TEXT.giftOfB)) && !(await bodyHas(pageA, U.giftOfBUx)));
    await shot(pageA, 'presentes-a-1440');
    await nav(pageB, 'Presentes').click();
    await refreshUi(pageB);
    await pageB.getByRole('heading', { name: 'CADERNO DE IDEIAS.' }).waitFor({ timeout: UI_TIMEOUT });
    check('Formulário recolhido para quem já tem ideias (B)', !(await pageB.locator('details.sec-card', { has: pageB.locator('form') }).first().evaluate((d) => d.open)));
    check('B não vê presentes de A', !(await bodyHas(pageB, idea1)) && !(await bodyHas(pageB, idea2)));
    check('B vê os próprios', await bodyHas(pageB, U.giftOfBUx));
    const listB = await pageB.locator('#sec-gift-recipients option').evaluateAll((os) => os.map((o) => o.value));
    check('Sugestões de B só têm destinatários de B', listB.every((r) => ['Pessoa A', U.recipientB].includes(r)), listB.join(','));
    const giftGets = backend.log.filter((l) => l.path === '/rest/v1/gifts' && l.method === 'GET');
    check('Toda leitura de presentes filtra owner_id', giftGets.length > 0 && giftGets.every((l) => /owner_id=eq\./.test(l.query)), giftGets.map((l) => l.query).join(' | '));
  });
}

async function scenariosLayout() {
  const pages = [['Radar', 'NO NOSSO RADAR'], ['Calendário', 'OS DIAS GANHAM EVENTOS.'], ['Compras', 'LEMBREI DA GENTE.'], ['Presentes', 'CADERNO DE IDEIAS.'], ['Histórico', null]];
  for (const width of [320, 390, 1440]) {
    await scenario(`layout-${width}`, async () => {
      const ctx = await newContext({ width, height: width < 600 ? 800 : 1000, label: `w${width}` });
      const page = await newPage(ctx, `w${width}`);
      await page.getByRole('heading', { name: /BOM TER VOCÊ AQUI/ }).waitFor({ timeout: UI_TIMEOUT });
      await noOverflow(page, 'Login');
      await login(page, F.USERS.a);
      for (const [label, heading] of pages) {
        await nav(page, label).click();
        if (heading) await page.getByRole('heading', { name: heading }).first().waitFor({ timeout: UI_TIMEOUT });
        else await page.locator('main#main').waitFor({ timeout: UI_TIMEOUT });
        await noOverflow(page, label);
        await shot(page, `${label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}-${width}`);
      }
      await nav(page, 'Radar').click();
      await page.locator('details.radar-filters > summary').click();
      await noOverflow(page, 'Radar com filtros abertos');
      await notCovered(page, 'details.radar-filters select, .place-groups button, .place-search input', `Filtros ${width}px`);
      await shot(page, `radar-filtros-${width}`);
      await goShopping(page);
      for (const d of await page.locator('details').all()) await d.evaluate((el) => { el.open = true; });
      await noOverflow(page, 'Compras com grupos e idas abertos');
      await notCovered(page, 'section[aria-labelledby="sec-market-trips-title"] li.sec-shop-row button, .sec-category-mercado li.sec-shop-row button', `Compras ${width}px`);
      await shot(page, `compras-aberto-${width}`);
      let dlg = await openEventFromRadar(page, U.multi);
      await noOverflow(page, 'Detalhe de evento com atividades');
      await shot(page, `evento-detalhe-${width}`);
      await dlg.getByRole('button', { name: 'Editar evento' }).click();
      dlg = openDialog(page);
      await dlg.locator('input[name="title"]').waitFor({ timeout: UI_TIMEOUT });
      await noOverflow(page, 'Editor de evento');
      for (const d of await dlg.locator('details').all()) await d.evaluate((el) => { el.open = true; });
      await noOverflow(page, 'Editor de evento com opcionais abertos');
      await shot(page, `evento-editor-${width}`);
      await dlg.getByRole('button', { name: 'Cancelar edição do evento' }).click();
      await closeEvent(page);
      await ctx.close();
    });
  }
}

async function scenarioDeleteTrip() {
  await scenario('mercado-excluir-evento-solta-selecao', async () => {
    const selected = backend.db.shopping_items.filter((i) => i.trip_event_id === IDS.uxTrip).map((i) => ({ ...i }));
    check('Há lembretes separados antes de excluir', selected.length >= 1, selected.map((i) => i.name).join(','));
    await goShopping(pageA);
    await tripSection(pageA).locator('details.sec-trip', { hasText: U.trip }).getByRole('button', { name: /Abrir evento/ }).click();
    const dlg = openDialog(pageA);
    await dlg.getByRole('heading', { name: U.trip }).first().waitFor({ timeout: UI_TIMEOUT });
    await dlg.getByRole('button', { name: 'Excluir evento' }).click();
    await dlg.getByRole('button', { name: 'Excluir definitivamente' }).click();
    check('Evento Mercado excluído', !!(await until(() => !eventRow(IDS.uxTrip))));
    for (const s of selected) {
      const now = item(s.id);
      check(`Lembrete "${s.name}" preservado com seleção solta`, now && now.trip_event_id === null && now.author_id === s.author_id && now.name === s.name && now.bought === s.bought, JSON.stringify(now));
    }
    info('Item exclusivo da lista do evento (event_id)', item(IDS.uxTripOnlyItem) ? 'mantido' : 'removido junto com o evento (lista por evento, legado)');
    await until(async () => (await pageA.locator('dialog[open]').count()) === 0, 5000);
    await goShopping(pageA);
    for (const s of selected) check(`"${s.name}" volta ao grupo Mercado na tela`, !!(await until(async () => (await reminderRow(pageA, s.name).count()) === 1)));
    await shot(pageA, 'mercado-apos-excluir-evento-1440');
  });
}

function finalChecks() {
  current = 'isolamento-final';
  const add = (name, ok, detail = '') => results.push({ scenario: current, name, passed: !!ok, detail: String(detail).slice(0, 600) });
  const sum = backend.summary();
  const unexpected = sum.violations.filter((v) => !(v.kind === 'trip-event-rule' && false));
  add('Sem violação de regra no mock', unexpected.length === 0, JSON.stringify(unexpected));
  add('Chave enviada é sempre a sintética', sum.badKeys.length === 0, sum.badKeys.join(','));
  add('Sem Storage/Edge Function/RPC', sum.storageHits.length === 0 && sum.functionsHits.length === 0 && sum.rpcHits.length === 0, JSON.stringify([sum.storageHits, sum.functionsHits, sum.rpcHits]));
  add('Websockets: só realtime do mock aceito', blockedSockets.every((s) => !s.origin.endsWith(backend.host)), JSON.stringify(blockedSockets.slice(0, 5)));
  add('Origens externas bloqueadas (informativo)', true, [...new Set(blocked.map((b) => b.origin))].join(', ') || 'nenhuma');
  add('Nenhum item duplicado por nome', new Set(backend.db.shopping_items.map((i) => i.name)).size === backend.db.shopping_items.length);
  add('Falha injetada usada só uma vez', sum.injectedFailures.length <= 1, JSON.stringify(sum.injectedFailures));
}

async function run() {
  const startedAt = new Date().toISOString();
  let meta = {}, fatal = null;
  try {
    const { pw, source } = loadPlaywright();
    const launch = { headless: true, args: ['--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-extensions'] };
    if (typeof args.edge === 'string') launch.executablePath = args.edge; else launch.channel = 'msedge';
    browser = await pw.chromium.launch(launch);
    meta = { playwrightSource: source, browserVersion: browser.version() };
    console.log(`MOCK sintético em ${backend.origin}. Preview: ${PREVIEW.origin}.`);
    await scenariosSession();
    if (!pageA || !pageB) throw new Error('Sessões sintéticas A/B não abriram; demais cenários dependem delas.');
    await scenariosMarket();
    await scenariosEvents();
    await scenariosPlaces();
    await scenariosGifts();
    await scenariosLayout();
    await scenarioDeleteTrip();
    finalChecks();
  } catch (e) {
    fatal = String(e && e.stack || e).slice(0, 2000);
    console.error(fatal);
  } finally {
    for (const c of contexts) await c.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
  const failed = results.filter((r) => !r.passed);
  const report = {
    synthetic: true,
    notice: 'Teste de UX sintético. Supabase é MOCK em memória (auth, REST, realtime) com regras assumidas do contrato de docs/ATUALIZACAO-UX.md; NÃO equivale às políticas RLS/SQL reais. Contas, lugares, eventos, compras e presentes são fictícios. Rede externa e websockets fora do mock bloqueados. Nenhuma sessão, backup ou dado real acessado.',
    previewOrigin: PREVIEW.origin, supabaseMockOrigin: backend.origin, fixedClock: F.FIXED_NOW,
    startedAt, finishedAt: new Date().toISOString(), ...meta, fatal,
    totals: { checks: results.length, passed: results.length - failed.length, failed: failed.length, scenariosExecuted: scenarios.length, scenariosFailed: scenarios.filter((s) => !s.passed).length, notRun: notRun.length },
    scenarios, notRun, failed, results, pageErrors, screenshots,
    blockedRequests: blocked.slice(0, 200), blockedSockets: blockedSockets.slice(0, 50),
    mock: backend.summary(),
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(`${report.totals.passed}/${report.totals.checks} verificações, ${report.totals.scenariosExecuted - report.totals.scenariosFailed}/${report.totals.scenariosExecuted} cenários executados. Relatório: ${REPORT}`);
  process.exitCode = fatal || failed.length ? 1 : 0;
}

run();
