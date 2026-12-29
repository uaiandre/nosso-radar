import { describe, expect, it } from 'vitest';
import { availableReminder, isMarketTrip, itemBelongsToEvent, marketSelection } from '../src/lib/market';
import type { RadarEvent, ShoppingItem } from '../src/lib/types';
const item = { id: 'item', group_id: 'couple', event_id: null, trip_event_id: null, author_id: 'partner', category: 'mercado', bought: false, name: 'Aveia', qty: '2', version: 7 } as ShoppingItem;
const event = { id: 'trip', group_id: 'couple', kind: 'mercado', has_list: true, archived: false, status: 'Ideia' } as RadarEvent;
describe('market reminder references', () => {
  it('selects by reference without copying or changing attribution/status', () => {
    const before = structuredClone(item);
    expect(marketSelection(item, event)).toEqual({ trip_event_id: 'trip' });
    expect(item).toEqual(before);
    expect(itemBelongsToEvent({ ...item, ...marketSelection(item, event) }, event.id)).toBe(true);
  });
  it('only selects outstanding loose market reminders', () => {
    expect(availableReminder(item)).toBe(true);
    for (const patch of [{ bought: true }, { category: 'casa' }, { event_id: 'dedicated' }, { trip_event_id: 'other' }]) {
      expect(() => marketSelection({ ...item, ...patch } as ShoppingItem, event)).toThrow();
    }
  });
  it('requires active list and same couple', () => {
    expect(isMarketTrip(event)).toBe(true);
    for (const patch of [{ kind: 'passeio' }, { has_list: false }, { archived: true }, { status: 'Fizemos' }, { group_id: 'other' }]) {
      expect(() => marketSelection(item, { ...event, ...patch } as RadarEvent)).toThrow();
    }
  });
  it('retains dedicated legacy event lists and deselects without deletion', () => {
    expect(itemBelongsToEvent({ ...item, event_id: event.id }, event.id)).toBe(true);
    const selected = { ...item, trip_event_id: event.id };
    const released = { ...selected, trip_event_id: null };
    expect(availableReminder(released)).toBe(true);
    expect(released).toEqual(item);
  });
});
