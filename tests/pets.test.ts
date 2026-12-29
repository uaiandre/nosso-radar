import {describe, expect, it} from 'vitest';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PETS, PetArt, PetNote, PetTrio, petFor, petSrc} from '../src/components/Pets';
import {AuthPanel} from '../src/components/AuthPanel';
import {HistoryPage} from '../src/components/HistoryPage';
import {GiftsPage} from '../src/components/GiftsPage';
import type {PageProps, Snapshot} from '../src/lib/types';

const root = join(__dirname, '..');
const PET_DIR = join(root, 'public', 'pets');
const imgs = (html: string) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);

describe('artes dos gatos em public/pets', () => {
  it('contém só as três artes aprovadas, sem fotos, humanos ou variantes', () => {
    expect(readdirSync(PET_DIR).sort()).toEqual(['lua.png', 'orion.png', 'saturno.png']);
  });

  it.each(PETS.map((p) => p.id))('%s é PNG RGBA 256x256, com transparência e leve', (id) => {
    const buf = readFileSync(join(PET_DIR, `${id}.png`));
    expect(buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect([buf.readUInt32BE(16), buf.readUInt32BE(20)]).toEqual([256, 256]);
    expect(buf[24], 'bit depth').toBe(8);
    expect(buf[25], 'color type 6 = RGBA').toBe(6);
    expect(buf.length).toBeLessThan(120 * 1024);
    expect(buf.includes(Buffer.from('eXIf')), 'sem EXIF').toBe(false);
  });
});

describe('petFor', () => {
  it('é estável para a mesma chave e sempre devolve um gato conhecido', () => {
    const ids = new Set<string>(PETS.map((p) => p.id));
    for (const key of ['', 'a', 'c0ffee00-0000-4000-8000-000000000001', 'lugar com acentuação ç']) {
      expect(ids.has(petFor(key))).toBe(true);
      expect(petFor(key)).toBe(petFor(key));
    }
  });
  it('varia entre lugares diferentes (os três aparecem)', () => {
    const seen = new Set(Array.from({length: 30}, (_, i) => petFor(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)));
    expect(seen.size).toBe(3);
  });
  it('não colapsa UUIDs quase iguais no mesmo gato', () => {
    const similar = [1, 2, 3, 4, 5].map((i) => `66666666-000${i}-4666-8666-66666666660${i}`);
    expect(new Set(similar.map(petFor)).size).toBe(3);
  });
});

describe('componentes decorativos', () => {
  it('PetArt é imagem decorativa de tamanho fixo e caminho relativo ao base', () => {
    const [tag] = imgs(renderToStaticMarkup(createElement(PetArt, {pet: 'orion', size: 44})));
    expect(tag).toContain('alt=""');
    expect(tag).toContain('aria-hidden="true"');
    expect(tag).toContain('width="44"');
    expect(tag).toContain('height="44"');
    expect(tag).toContain(`src="${petSrc('orion')}"`);
    expect(petSrc('orion')).toMatch(/pets\/orion\.png$/);
    expect(petSrc('orion')).not.toMatch(/^https?:/);
  });
  it('PetTrio mostra Saturno, Lua e Orion nessa ordem, escondido de leitores de tela', () => {
    const html = renderToStaticMarkup(createElement(PetTrio));
    expect(html).toContain('<span class="pet-trio" aria-hidden="true">');
    expect(imgs(html).map((t) => /data-pet="(\w+)"/.exec(t)?.[1])).toEqual(['saturno', 'lua', 'orion']);
    expect(imgs(html).every((t) => t.includes('loading="eager"'))).toBe(true);
  });
  it('PetNote preserva o texto do estado vazio', () => {
    const html = renderToStaticMarkup(createElement(PetNote, {pet: 'lua', children: createElement('p', {className: 'muted'}, 'Texto original.')}));
    expect(html).toContain('<p class="muted">Texto original.</p>');
    expect(imgs(html)).toHaveLength(1);
  });
});

const U = '00000000-0000-4000-8000-0000000000a1';
function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {group: {id: 'g'} as Snapshot['group'], profiles: [{user_id: U, display_name: 'Pessoa A'} as Snapshot['profiles'][number]],
    places: [], events: [], interests: [], seen: [], items: [], comments: [], gifts: [], dates: [], ...over};
}
const noop = async () => {};
const props = (s: Snapshot): PageProps => ({snapshot: s, userId: U, busy: false, onSave: noop, onDelete: noop, onInterest: noop, onSeen: noop, onError: () => {}});

describe('integração nas telas', () => {
  it('login mostra o trio sem mudar títulos, campos e botão', () => {
    const html = renderToStaticMarkup(createElement(AuthPanel));
    expect(html).toContain('class="pet-trio"');
    expect(imgs(html).filter((t) => t.includes('pet-art'))).toHaveLength(3);
    for (const text of ['BOM TER VOCÊ AQUI.', 'Entrar no nosso radar', 'Esqueci minha senha']) expect(html).toContain(text);
  });
  it('Histórico vazio mostra Orion junto do texto; com evento feito, não', () => {
    const empty = renderToStaticMarkup(createElement(HistoryPage, {...props(snapshot()), onOpenEvent: () => {}}));
    expect(empty).toMatch(/data-pet="orion"[^>]*>.*Quando marcarem um evento como Fizemos, ele aparece aqui\./);
    expect(empty).toContain('Nenhum evento arquivado.');
    expect(imgs(empty).filter((t) => t.includes('pet-art'))).toHaveLength(1);
  });
  it('Presentes vazio mostra Lua; caderno com ideia não mostra gato', () => {
    const empty = renderToStaticMarkup(createElement(GiftsPage, props(snapshot())));
    expect(empty).toContain('data-pet="lua"');
    expect(empty).toContain('Seu caderno está vazio.');
    const gift = {id: 'x', owner_id: U, recipient: 'Mãe', idea: 'Livro', occasion: '', url: '', note: '', updated_at: '2026-12-01T00:00:00Z', version: 1};
    const filled = renderToStaticMarkup(createElement(GiftsPage, props(snapshot({gifts: [gift as unknown as Snapshot['gifts'][number]]}))));
    expect(filled).not.toContain('pet-art');
  });
});

describe('service worker e as artes', () => {
  const SCOPE = 'https://radar.example/app/';
  function handled(url: string) {
    let listener: (e: any) => void = () => {};
    vm.runInNewContext(readFileSync(join(root, 'public/sw.js'), 'utf8'), {
      URL, Response, Request, Promise, Headers, caches: {open: async () => ({put: async () => {}})}, fetch: async () => new Response('ok'),
      self: {registration: {scope: SCOPE}, addEventListener: (t: string, cb: (e: any) => void) => { if (t === 'fetch') listener = cb; }},
    });
    let responded = false;
    const req: any = new Request(url);
    Object.defineProperty(req, 'mode', {value: 'no-cors'});
    listener({request: req, respondWith: () => { responded = true; }});
    return responded;
  }
  it.each(PETS.map((p) => p.id))('guarda pets/%s.png', (id) => expect(handled(`${SCOPE}pets/${id}.png`)).toBe(true));
  it.each(['pets/andre.png', 'pets/laura.png', 'pets/saturno-com-coleira.png', 'pets/saturno.png?v=1', 'pets/', 'pets/lua.jpg', 'pets/sub/lua.png'])('não guarda %s', (rel) => {
    expect(handled(SCOPE + rel)).toBe(false);
  });
});
