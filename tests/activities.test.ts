import { describe, expect, it } from 'vitest';
import { formatActivities, optionalListHidden, parseActivities } from '../src/components/EventEditor';

describe('optional multiple activities', () => {
  it('keeps lunch, swim and exhibition together without requiring one primary activity', () => {
    const labels = parseActivities('Almoço, Nadar, Exposição');
    expect(labels).toEqual(['Almoço', 'Nadar', 'Exposição']);
    expect(formatActivities(labels)).toBe('Almoço, Nadar, Exposição');
  });
  it('allows a general visit with no activities', () => {
    expect(parseActivities(undefined)).toEqual([]);
    expect(formatActivities([])).toBe('');
  });
  it('removes whitespace and case/accent duplicates without altering unknown spelling', () => {
    expect(parseActivities(' Café , cafe, Atividade minha , , atividade minha')).toEqual(['Café', 'Atividade minha']);
  });
  it('hides optional shopping setup for walks and gym, not market', () => {
    expect(optionalListHidden('passeio')).toBe(true);
    expect(optionalListHidden('treinar')).toBe(true);
    expect(optionalListHidden('mercado')).toBe(false);
  });
});
