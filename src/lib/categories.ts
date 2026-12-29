export type PlaceGroup = 'comer' | 'cultura' | 'ar-livre' | 'multiuso' | 'viagens';

export const placeGroups: readonly [PlaceGroup, string][] = [
  ['comer', 'Comer'], ['cultura', 'Cultura'], ['ar-livre', 'Ar livre'], ['multiuso', 'Multiuso'], ['viagens', 'Viagens'],
];

const DIACRITICS = /[\u0300-\u036f]/g;

export function normalKey(value: string): string {
  return String(value ?? '').normalize('NFD').replace(DIACRITICS, '').toLocaleLowerCase('pt-BR').replace(/\s+/g, ' ').trim();
}

const CURATED: ReadonlyMap<string, string> = new Map(Object.entries({
  'cafe': 'Café', 'cafe da manha': 'Café da manhã', 'cafeteria': 'Cafeteria', 'exposicao': 'Exposição', 'passeio': 'Passeio',
  'day use': 'Day use', 'day-use': 'Day use', 'dayuse': 'Day use', 'museu': 'Museu', 'parque': 'Parque',
  'restaurante': 'Restaurante', 'bar': 'Bar', 'cinema': 'Cinema', 'teatro': 'Teatro', 'show': 'Show', 'musica': 'Música',
  'praia': 'Praia', 'trilha': 'Trilha', 'cachoeira': 'Cachoeira', 'mirante': 'Mirante', 'jardim': 'Jardim',
  'natureza': 'Natureza', 'ar livre': 'Ar livre', 'viagem': 'Viagem', 'hospedagem': 'Hospedagem', 'hotel': 'Hotel',
  'pousada': 'Pousada', 'shopping': 'Shopping', 'multiuso': 'Multiuso', 'sesc': 'SESC', 'mercado': 'Mercado', 'feira': 'Feira',
  'lanche': 'Lanche', 'brunch': 'Brunch', 'almoco': 'Almoço', 'jantar': 'Jantar', 'padaria': 'Padaria', 'doceria': 'Doceria',
  'sorveteria': 'Sorveteria', 'pizzaria': 'Pizzaria', 'piscina': 'Piscina', 'treino': 'Treino', 'academia': 'Academia',
  'cultura': 'Cultura', 'arte': 'Arte', 'livraria': 'Livraria', 'vegano': 'Vegano', 'vegana': 'Vegana',
  'vegetariano': 'Vegetariano', 'japones': 'Japonês', 'arabe': 'Árabe', 'italiano': 'Italiano', 'romantico': 'Romântico',
  'aniversario': 'Aniversário', 'pet friendly': 'Pet friendly',
}));

const DEFAULT_SUGGESTIONS = ['Café', 'Passeio', 'Exposição', 'Day use', 'Almoço', 'Piscina', 'Show', 'Trilha'];

export function categoryLabel(value: string): string {
  const clean = String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const curated = CURATED.get(normalKey(clean));
  if (curated) return curated;
  const [first, ...rest] = Array.from(clean);
  return first.toLocaleUpperCase('pt-BR') + rest.join('');
}

const hasAccent = (label: string) => label.normalize('NFD') !== label.normalize('NFD').replace(DIACRITICS, '');

/** Keeps the first spelling per key, unless a later one carries accents someone actually typed. */
function dedupe(values: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const value of values) {
    const label = categoryLabel(value);
    const key = normalKey(label);
    if (!key) continue;
    const kept = byKey.get(key);
    if (kept === undefined || (!hasAccent(kept) && hasAccent(label))) byKey.set(key, label);
  }
  return [...byKey.values()];
}

export function normalizeCategories(values: readonly string[]): string[] {
  return dedupe(values);
}

export function categorySuggestions(values: readonly string[]): string[] {
  return dedupe([...values, ...DEFAULT_SUGGESTIONS]).sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
}

const TYPE_GROUP: Readonly<Record<string, PlaceGroup>> = {
  restaurante: 'comer', cafe: 'comer', bar: 'comer',
  cinema: 'cultura', teatro: 'cultura', museu: 'cultura',
  parque: 'ar-livre',
  multiuso: 'multiuso',
  hospedagem: 'viagens', viagem: 'viagens',
};

const CATEGORY_GROUP: ReadonlyMap<string, PlaceGroup> = new Map([
  ...['cafe', 'cafe da manha', 'cafeteria', 'restaurante', 'bar', 'lanche', 'brunch', 'almoco', 'jantar', 'padaria', 'doceria', 'sorveteria', 'pizzaria'].map((k) => [k, 'comer'] as const),
  ...['exposicao', 'museu', 'teatro', 'show', 'cinema', 'musica', 'cultura', 'arte', 'livraria'].map((k) => [k, 'cultura'] as const),
  ...['parque', 'passeio', 'trilha', 'praia', 'cachoeira', 'mirante', 'jardim', 'natureza', 'ar livre'].map((k) => [k, 'ar-livre'] as const),
  ...['shopping', 'multiuso', 'sesc'].map((k) => [k, 'multiuso'] as const),
  ...['viagem', 'hospedagem', 'hotel', 'pousada'].map((k) => [k, 'viagens'] as const),
]);

/** Every group the type or any category points to; a place can be found under several groups without being duplicated. */
export function placeGroupsFor(place: { type: string; categories: readonly string[] }): PlaceGroup[] {
  const found = new Set<PlaceGroup>();
  if (Object.prototype.hasOwnProperty.call(TYPE_GROUP, place.type)) found.add(TYPE_GROUP[place.type]);
  for (const category of place.categories) {
    const group = CATEGORY_GROUP.get(normalKey(categoryLabel(category)));
    if (group) found.add(group);
  }
  return placeGroups.map(([g]) => g).filter((g) => found.has(g));
}

/** Primary group for visual grouping only: the type wins, otherwise the first category that maps. */
export function placeGroup(place: { type: string; categories: readonly string[] }): PlaceGroup | null {
  if (Object.prototype.hasOwnProperty.call(TYPE_GROUP, place.type)) return TYPE_GROUP[place.type];
  for (const category of place.categories) {
    const group = CATEGORY_GROUP.get(normalKey(categoryLabel(category)));
    if (group) return group;
  }
  return null;
}

export function sameCategory(a: string, b: string): boolean {
  const key = normalKey(categoryLabel(a));
  return key !== '' && key === normalKey(categoryLabel(b));
}

export function placeMatchesQuery(place: { title: string; type: string; categories: readonly string[] }, query: string, typeText: string): boolean {
  const q = normalKey(query);
  if (!q) return true;
  return normalKey([place.title, place.type, typeText, ...place.categories.map(categoryLabel)].join(' ')).includes(q);
}
