export type UUID = string;
export type CostKind = 'person' | 'total' | 'individual';
export type EventStatus = 'Ideia' | 'Combinado' | 'Fizemos';
export type ShoppingCategory = 'casa' | 'carro' | 'mercado' | 'outros';
export interface Versioned { id: UUID; group_id: UUID; version: number; created_at: string; updated_at: string; }
export interface Profile { user_id: UUID; group_id: UUID; display_name: string; avatar_path: string | null; updated_at: string; }
export interface Group { id: UUID; name: string; }
export interface Place extends Versioned {
  author_id: UUID; legacy_id: number | null; title: string; type: string; description: string;
  categories: string[]; cuisine: string; vegan: 'unknown' | 'yes' | 'no'; address: string;
  lat: number | null; lng: number | null; cost: number | null; cost_kind: 'person' | 'total';
}
export interface RadarEvent extends Versioned {
  author_id: UUID; legacy_id: number | null; place_id: UUID | null; title: string;
  expected_for: UUID | null; kind: string; category: string; art: string; description: string;
  destination: string; status: EventStatus; previous_status: 'Ideia' | 'Combinado' | null;
  date: string | null; time: string | null; cost: number | null; cost_kind: CostKind;
  person_costs: Record<UUID, number | null> | null; niche: Record<string, string>;
  has_list: boolean; purchase_mode: 'juntos' | 'buscar' | 'pedir'; archived: boolean;
  completed_at: string | null; completed_by: UUID | null;
}
export interface Interest { group_id: UUID; event_id: UUID; user_id: UUID; created_at: string; }
export interface PlaceSeen { group_id: UUID; place_id: UUID; user_id: UUID; created_at: string; }
export interface ShoppingItem extends Versioned {
  author_id: UUID; event_id: UUID | null; trip_event_id?: UUID | null; legacy_id: number | null; name: string; qty: string;
  note: string; category: ShoppingCategory; bought: boolean;
}
export interface EventComment extends Versioned { event_id: UUID; author_id: UUID; text: string; }
export interface Gift extends Versioned { owner_id: UUID; recipient: string; idea: string; occasion: string; url: string; note: string; }
export interface SpecialDate extends Versioned { author_id: UUID; title: string; day: number; month: number; start_year: number | null; }
export interface Snapshot {
  group: Group; profiles: Profile[]; places: Place[]; events: RadarEvent[]; interests: Interest[];
  seen: PlaceSeen[]; items: ShoppingItem[]; comments: EventComment[]; gifts: Gift[]; dates: SpecialDate[];
}
export type EntityName = 'places' | 'events' | 'shopping_items' | 'event_comments' | 'gifts' | 'special_dates';
export type MutableEntity = Place | RadarEvent | ShoppingItem | EventComment | Gift | SpecialDate;
export interface SaveResult<T> { data: T; reconciled?: boolean; }
export interface UserIdentity { id: UUID; email?: string; }
export type ConnectionState = 'loading' | 'online' | 'offline' | 'error';

export interface PageProps {
  snapshot: Snapshot;
  userId: UUID;
  busy: boolean;
  onSave: (table: EntityName, values: Record<string, unknown>, original?: Versioned) => Promise<void>;
  onDelete: (table: EntityName, original: Versioned) => Promise<void>;
  onInterest: (eventId: UUID, interested: boolean) => Promise<void>;
  onSeen: (placeId: UUID) => Promise<void>;
  onError: (error: unknown) => void;
}
