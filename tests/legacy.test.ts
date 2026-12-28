import { describe, it, expect } from 'vitest';
import { inspectLegacyBackup, parseLegacyPlaces, suggestLegacyAuthorMap, LegacyImportError } from '../src/lib/legacy';
import * as legacy from '../src/lib/legacy';
import type { Profile } from '../src/lib/types';

// Synthetic fixtures only: never load a real backup here.
const G = '11111111-1111-4111-8111-111111111111';
const OTHER_G = '22222222-2222-4222-8222-222222222222';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const L = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const X = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const profile = (user_id: string, display_name: string, group_id = G): Profile => ({ user_id, group_id, display_name, avatar_path: null, updated_at: '2026-01-01T00:00:00Z' });
const PROFILES = [profile(A, 'André'), profile(L, 'Laura')];

const place = (over: Record<string, unknown> = {}) => ({
  id: 1, title: 'Lugar teste', type: 'restaurante', description: 'linha 1\nlinha 2', categories: ['Comer', 'Noite'],
  cost: 42.5, costKind: 'person', address: 'Rua Fictícia, 1', lat: -10.5, lng: -20.25, author: 'André', seenBy: [],
  cuisine: 'japonesa', vegan: 'yes', ...over,
});
const backup = (over: Record<string, unknown> = {}) => ({ places: [place()], plans: [], items: [], nextId: 10, ...over });
const json = (v: unknown) => JSON.stringify(v);
const problems = (fn: () => unknown): string[] => {
  try { fn(); } catch (e) { expect(e).toBeInstanceOf(LegacyImportError); return (e as LegacyImportError).problems; }
  throw new Error('esperava LegacyImportError');
};

describe('parseLegacyPlaces: campos preservados', () => {
  it('converte lugar sem reclassificar nem alterar valores', () => {
    const [row] = parseLegacyPlaces(json(backup()), PROFILES, G);
    expect(row).toEqual({
      legacy_id: 1, author_id: A, title: 'Lugar teste', type: 'restaurante', description: 'linha 1\nlinha 2',
      categories: ['Comer', 'Noite'], cuisine: 'japonesa', vegan: 'yes', address: 'Rua Fictícia, 1',
      lat: -10.5, lng: -20.25, cost: 42.5, cost_kind: 'person',
    });
  });
  it('não inclui id, group_id nem campos de versão', () => {
    const [row] = parseLegacyPlaces(json(backup()), PROFILES, G);
    for (const k of ['id', 'group_id', 'version', 'created_at', 'updated_at']) expect(row).not.toHaveProperty(k);
  });
  it('cuisine e vegan ausentes recebem padrões vazio/unknown', () => {
    const p = place(); delete (p as Record<string, unknown>).cuisine; delete (p as Record<string, unknown>).vegan;
    const [row] = parseLegacyPlaces(json(backup({ places: [p] })), PROFILES, G);
    expect(row.cuisine).toBe('');
    expect(row.vegan).toBe('unknown');
  });
  it('aceita coordenadas vazias e custo nulo', () => {
    const [row] = parseLegacyPlaces(json(backup({ places: [place({ lat: null, lng: null, cost: null, costKind: 'total' })] })), PROFILES, G);
    expect(row).toMatchObject({ lat: null, lng: null, cost: null, cost_kind: 'total' });
  });
  it('aceita envelope do protótipo', () => {
    const rows = parseLegacyPlaces(json({ app: 'nosso-radar', schema: 1, savedAt: '2026-12-22T10:00:00Z', data: backup() }), PROFILES, G);
    expect(rows).toHaveLength(1);
  });
  it('mapeia autoria por pessoa e conta sem expor coordenadas', () => {
    const r = inspectLegacyBackup(json(backup({ places: [place(), place({ id: 2, author: 'Laura', lat: null, lng: null })] })), PROFILES, G);
    expect(r.rows.map((x) => [x.legacy_id, x.author_id])).toEqual([[1, A], [2, L]]);
    expect(r.byAuthor).toEqual({ André: 1, Laura: 1 });
    expect(r.withCoordinates).toBe(1);
    expect(r.authors).toEqual({ André: A, Laura: L });
  });
  it('módulo não exporta funções de rede/importação', () => {
    expect(Object.keys(legacy).sort()).toEqual(['LEGACY_AUTHORS', 'LEGACY_CUISINES', 'LEGACY_MAX_BYTES', 'LEGACY_PLACE_TYPES', 'LegacyImportError', 'inspectLegacyBackup', 'parseLegacyPlaces', 'suggestLegacyAuthorMap']);
  });
});

describe('mapeamento de autoria confirmado pelo usuário', () => {
  it('sugere por nome ignorando acento e caixa, só no grupo', () => {
    expect(suggestLegacyAuthorMap([profile(A, ' andre '), profile(L, 'LAURA'), profile(X, 'André', OTHER_G)], G)).toEqual({ André: A, Laura: L });
  });
  it('não sugere quando o nome é ambíguo', () => {
    expect(suggestLegacyAuthorMap([profile(A, 'André'), profile(X, 'Andre')], G)).toEqual({});
  });
  it('usa mapa manual escolhido pelo usuário', () => {
    const [row] = parseLegacyPlaces(json(backup()), [profile(A, 'Dé'), profile(L, 'Lau')], G, { André: A });
    expect(row.author_id).toBe(A);
  });
  it('recusa autor sem perfil escolhido', () => {
    expect(problems(() => parseLegacyPlaces(json(backup()), [profile(A, 'Outro nome')], G)).join()).toMatch(/escolha o perfil de André/);
  });
  it('recusa perfil de outro grupo', () => {
    expect(problems(() => parseLegacyPlaces(json(backup()), [...PROFILES, profile(X, 'Z', OTHER_G)], G, { André: X })).join()).toMatch(/não pertence/);
  });
  it('recusa duas pessoas no mesmo perfil', () => {
    const b = backup({ places: [place(), place({ id: 2, author: 'Laura' })] });
    expect(problems(() => parseLegacyPlaces(json(b), PROFILES, G, { André: A, Laura: A })).join()).toMatch(/mesmo perfil/);
  });
  it('recusa autor fora da lista antiga', () => {
    expect(problems(() => parseLegacyPlaces(json(backup({ places: [place({ author: 'Mallory' })] })), PROFILES, G)).join()).toMatch(/author: valor não permitido/);
  });
});

describe('sem perda silenciosa', () => {
  it('recusa backup com eventos', () => {
    expect(problems(() => parseLegacyPlaces(json(backup({ plans: [{ id: 5 }] })), PROFILES, G)).join()).toMatch(/1 evento/);
  });
  it('recusa backup com itens', () => {
    expect(problems(() => parseLegacyPlaces(json(backup({ items: [{ id: 5 }, { id: 6 }] })), PROFILES, G)).join()).toMatch(/2 item/);
  });
  it('recusa backup sem lugares', () => {
    expect(problems(() => parseLegacyPlaces(json(backup({ places: [] })), PROFILES, G)).join()).toMatch(/nenhum lugar/);
  });
  it('fotos de perfil são descartadas com aviso, nunca viram linhas', () => {
    const r = inspectLegacyBackup(json(backup({ profiles: { André: { image: 'data:image/png;base64,AAAA' }, Laura: { image: null } } })), PROFILES, G);
    expect(r.warnings.join()).toMatch(/1 foto/);
    expect(JSON.stringify(r.rows)).not.toContain('data:image');
  });
  it('marcações de visto geram aviso', () => {
    const r = inspectLegacyBackup(json(backup({ places: [place({ seenBy: ['André', 'Laura'] })] })), PROFILES, G);
    expect(r.warnings.join()).toMatch(/2 marcação/);
  });
});

describe('validação estrita', () => {
  it.each([
    ['tipo fora da lista não é reclassificado', place({ type: 'balada' }), /type: valor não permitido/],
    ['culinária desconhecida', place({ cuisine: 'tailandesa' }), /cuisine: valor não permitido/],
    ['vegano inválido', place({ vegan: 'talvez' }), /vegan: valor não permitido/],
    ['latitude sem longitude', place({ lng: null }), /precisam vir juntas/],
    ['coordenada fora do mapa', place({ lat: 91 }), /coordenadas inválidas/],
    ['coordenada em texto', place({ lat: '-10', lng: '-20' }), /coordenadas inválidas/],
    ['título vazio', place({ title: '  ' }), /title: texto obrigatório/],
    ['controle no título', place({ title: 'a\u0000b' }), /caractere de controle/],
    ['quebra de linha no endereço', place({ address: 'a\nb' }), /caractere de controle/],
    ['título longo', place({ title: 'x'.repeat(161) }), /acima de 160/],
    ['categoria repetida', place({ categories: ['A', 'A'] }), /categoria repetida/],
    ['categoria não-texto', place({ categories: [{}] }), /precisa ser texto/],
    ['custo negativo', place({ cost: -1 }), /cost/],
    ['tipo de custo individual', place({ costKind: 'individual' }), /costKind/],
    ['id não inteiro', place({ id: 1.5 }), /inteiro positivo/],
    ['campo extra', place({ evil: 1 }), /campo desconhecido: evil/],
    ['seenBy inválido', place({ seenBy: ['Mallory'] }), /seenBy/],
  ])('recusa %s', (_n, p, re) => {
    expect(problems(() => parseLegacyPlaces(json(backup({ places: [p] })), PROFILES, G)).join(' | ')).toMatch(re);
  });
  it('recusa campo obrigatório ausente', () => {
    const p = place(); delete (p as Record<string, unknown>).address;
    expect(problems(() => parseLegacyPlaces(json(backup({ places: [p] })), PROFILES, G)).join()).toMatch(/campo ausente: address/);
  });
  it('recusa __proto__ como campo', () => {
    const text = json(backup()).replace('"id":1,', '"__proto__":{"x":1},"id":1,');
    expect(problems(() => parseLegacyPlaces(text, PROFILES, G)).join()).toMatch(/campo desconhecido: __proto__/);
  });
  it('recusa ID repetido', () => {
    expect(problems(() => parseLegacyPlaces(json(backup({ places: [place(), place()] })), PROFILES, G)).join()).toMatch(/ID 1 repetido/);
  });
  it('recusa nextId menor que o maior ID', () => {
    expect(problems(() => parseLegacyPlaces(json(backup({ nextId: 1 })), PROFILES, G)).join()).toMatch(/nextId/);
  });
  it('recusa campo desconhecido no topo', () => {
    expect(problems(() => parseLegacyPlaces(json({ ...backup(), gifts: [] }), PROFILES, G)).join()).toMatch(/campo desconhecido: gifts/);
  });
  it('recusa envelope de outro app ou versão nova', () => {
    expect(problems(() => parseLegacyPlaces(json({ app: 'x', schema: 1, data: backup() }), PROFILES, G)).join()).toMatch(/não é um backup/);
    expect(problems(() => parseLegacyPlaces(json({ app: 'nosso-radar', schema: 2, data: backup() }), PROFILES, G)).join()).toMatch(/mais nova/);
  });
  it('recusa JSON inválido, vazio, grupo inválido e arquivo grande', () => {
    expect(problems(() => parseLegacyPlaces('{', PROFILES, G)).join()).toMatch(/JSON/);
    expect(problems(() => parseLegacyPlaces('  ', PROFILES, G)).join()).toMatch(/vazio/);
    expect(problems(() => parseLegacyPlaces(json(backup()), PROFILES, 'x')).join()).toMatch(/grupo/);
    expect(problems(() => parseLegacyPlaces(' '.repeat(8 * 1024 * 1024 + 1), PROFILES, G)).join()).toMatch(/8 MB/);
  });
  it('recusa mais de 1000 lugares', () => {
    const places = Array.from({ length: 1001 }, (_, i) => place({ id: i + 1 }));
    expect(problems(() => parseLegacyPlaces(json(backup({ places, nextId: 2000 })), PROFILES, G)).join()).toMatch(/mais de 1000/);
  });
  it('limita a quantidade de erros reportados', () => {
    const places = Array.from({ length: 30 }, (_, i) => place({ id: i + 1, type: 'x' }));
    expect(problems(() => parseLegacyPlaces(json(backup({ places, nextId: 99 })), PROFILES, G)).length).toBeLessThanOrEqual(8);
  });
});
