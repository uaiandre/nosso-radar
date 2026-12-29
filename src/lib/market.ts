import type { RadarEvent, ShoppingItem } from './types';

/** A trip selects an existing reminder. It never copies it or changes who requested it. */
export const isMarketTrip = (event: RadarEvent) => event.kind === 'mercado' && event.has_list && !event.archived && event.status !== 'Fizemos';
export const isMarketReminder = (item: ShoppingItem) => !item.event_id && item.category === 'mercado';
export const availableReminder = (item: ShoppingItem) => isMarketReminder(item) && !item.bought && !item.trip_event_id;
export const itemBelongsToEvent = (item: ShoppingItem, id: string) => item.event_id === id || item.trip_event_id === id;
export function marketSelection(item: ShoppingItem, event: RadarEvent): { trip_event_id: string } {
  if (!availableReminder(item) || !isMarketTrip(event) || item.group_id !== event.group_id) {
    throw new Error('Este lembrete ou esta ida mudou. Confira a lista antes de selecionar.');
  }
  return { trip_event_id: event.id };
}
