import { describe, it, expect } from 'vitest';
import { categoryLabel, categorySuggestions, normalKey, normalizeCategories, placeGroup, placeGroupsFor, placeMatchesQuery, sameCategory } from '../src/lib/categories';

describe('normalKey', () => {
  it('ignora caixa, acentos e espaços repetidos', () => {
    expect(normalKey('  Exposição   de   Arte ')).toBe('exposicao de arte');
    expect(normalKey('CAFÉ')).toBe(normalKey('cafe'));
  });
  it('trata vazio', () => expect(normalKey('   ')).toBe(''));
});

describe('categoryLabel', () => {
  it.each([['cafe', 'Café'], ['Café', 'Café'], ['passeio', 'Passeio'], ['PASSEIO', 'Passeio'], ['exposicao', 'Exposição'], ['day use', 'Day use'], ['Day-Use', 'Day use'], ['sesc', 'SESC']])('rótulo curado %s → %s', (input, label) => {
    expect(categoryLabel(input)).toBe(label);
  });
  it('só sobe a primeira letra e preserva siglas', () => {
    expect(categoryLabel('rolê com a turma')).toBe('Rolê com a turma');
    expect(categoryLabel('MASP de domingo')).toBe('MASP de domingo');
  });
  it('não inventa acento em termo desconhecido', () => expect(categoryLabel('praca')).toBe('Praca'));
  it('normaliza espaços', () => expect(categoryLabel('  boteco   raiz ')).toBe('Boteco raiz'));
  it('vazio continua vazio', () => expect(categoryLabel('  ')).toBe(''));
});

describe('normalizeCategories', () => {
  it('remove duplicatas por caixa, acento e espaço, mantendo a ordem', () => {
    expect(normalizeCategories(['cafe', 'Passeio', 'Café', ' passeio ', 'Piscina'])).toEqual(['Café', 'Passeio', 'Piscina']);
  });
  it('prefere a grafia com acento digitada por alguém', () => {
    expect(normalizeCategories(['praca', 'Praça'])).toEqual(['Praça']);
    expect(normalizeCategories(['Praça', 'praca'])).toEqual(['Praça']);
  });
  it('descarta itens vazios', () => expect(normalizeCategories(['', '  ', 'Treino'])).toEqual(['Treino']));
});

describe('categorySuggestions', () => {
  it('inclui Day use e categorias existentes sem duplicar', () => {
    const list = categorySuggestions(['cafe', 'Café', 'boteco']);
    expect(list).toContain('Day use');
    expect(list).toContain('Boteco');
    expect(list.filter((c) => normalKey(c) === 'cafe')).toEqual(['Café']);
  });
  it('ordena em pt-BR', () => {
    const list = categorySuggestions([]);
    expect([...list].sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }))).toEqual(list);
  });
});

describe('grupos e busca', () => {
  it('grupo primário: tipo decide e categorias só complementam', () => {
    expect(placeGroup({ type: 'restaurante', categories: ['Exposição'] })).toBe('comer');
    expect(placeGroup({ type: 'outro', categories: ['sesc', 'piscina'] })).toBe('multiuso');
    expect(placeGroup({ type: 'outro', categories: ['exposicao'] })).toBe('cultura');
    expect(placeGroup({ type: 'hospedagem', categories: ['Day use'] })).toBe('viagens');
    expect(placeGroup({ type: 'multiuso', categories: [] })).toBe('multiuso');
  });
  it('Day use não presume grupo nem oferta', () => {
    expect(placeGroup({ type: 'outro', categories: ['Day use'] })).toBeNull();
    expect(placeGroupsFor({ type: 'outro', categories: ['Day use'] })).toEqual([]);
  });
  it('multiuso com Almoço e Exposição aparece em Comer, Cultura e Multiuso', () => {
    expect(placeGroupsFor({ type: 'multiuso', categories: ['Almoço', 'Piscina', 'exposicao'] })).toEqual(['comer', 'cultura', 'multiuso']);
  });
  it('grupos sobrepostos não repetem o mesmo grupo', () => {
    expect(placeGroupsFor({ type: 'parque', categories: ['Passeio', 'trilha'] })).toEqual(['ar-livre']);
    expect(placeGroupsFor({ type: 'casa', categories: [] })).toEqual([]);
  });
  it('categorias legadas comparam como equivalentes', () => {
    expect(sameCategory('passeio', 'Passeio')).toBe(true);
    expect(sameCategory('cafe', 'Café')).toBe(true);
    expect(sameCategory('', '')).toBe(false);
  });
  it('busca por nome, categoria e tipo sem acento ou caixa', () => {
    const place = { title: 'Sesc Pinheiros', type: 'multiuso', categories: ['exposicao', 'Piscina'] };
    expect(placeMatchesQuery(place, 'PINHEIROS', 'Multiuso')).toBe(true);
    expect(placeMatchesQuery(place, 'exposição', 'Multiuso')).toBe(true);
    expect(placeMatchesQuery(place, 'multiuso', 'Multiuso')).toBe(true);
    expect(placeMatchesQuery(place, 'cinema', 'Multiuso')).toBe(false);
    expect(placeMatchesQuery(place, '  ', 'Multiuso')).toBe(true);
  });
});
