export const tripFields = {
  travel_mode: {
    label: 'Travel mode',
    values: { flight_carry_on: 'Carry-on flight', flight_checked: 'Checked flight', road_trip: 'Road trip' },
  },
  purpose: { label: 'Purpose', values: { work: 'Work', pleasure: 'Pleasure', mixed: 'Mixed' } },
  climate: { label: 'Climate', values: { warm: 'Warm', cold: 'Cold', variable: 'Variable' } },
  duration: {
    label: 'Duration',
    values: { day_trip: 'Day trip', overnight: 'Overnight', weekend: 'Weekend', week: 'Week', two_weeks: 'Two weeks', month: 'Month', extended: 'Extended' },
  },
  distance: { label: 'Distance', values: { near: 'Near (under 4 hours)', far: 'Far (4 hours or more)' } },
  companions: { label: 'Companions', values: { solo: 'Solo', partner: 'Partner', family: 'Family' } },
  photo_gear_level: { label: 'Photo gear', values: { none: 'None', minimal: 'Minimal', standard: 'Standard', work: 'Work' } },
} as const;

export type TripField = keyof typeof tripFields;
export type TripParameters = { [K in TripField]: keyof (typeof tripFields)[K]['values'] };
export const tripFieldNames = Object.keys(tripFields) as TripField[];

export interface Location {
  name: string;
  display_name: string;
  latitude: number;
  longitude: number;
}

export interface TripInput extends TripParameters {
  name: string;
  template_id: number | null;
  start_date: string | null;
  end_date: string | null;
  departure_time: string | null;
  return_departure_time: string | null;
  notes: string | null;
  destination: Location | null;
}

export interface Trip extends TripInput {
  id: number;
  packing_time_seconds: number;
  total_items: number;
  packed_items: number;
  essential_total: number;
  essential_packed: number;
  return_total: number;
  return_packed: number;
}

export interface TripTemplate extends TripParameters {
  id: number;
  name: string;
}

export interface Category {
  id: number;
  name: string;
  icon: string | null;
  item_count: number;
}

export interface ItemInput {
  category_id: number;
  name: string;
  quantity: number;
  is_essential: boolean;
  notes: string | null;
}

export interface TripItem extends ItemInput {
  id: number;
  is_packed: boolean;
  is_return_packed: boolean;
  is_return_only: boolean;
  is_user_added: boolean;
}

export interface TemplateInput extends Omit<ItemInput, 'quantity'> {
  quantity_expression: string;
  conditions: string | null;
}

export interface ItemTemplate extends TemplateInput {
  id: number;
  is_user_created: boolean;
}

export interface DayForecast {
  date: string;
  temp_high: number | null;
  temp_low: number | null;
  precipitation_chance: number | null;
  weather_description: string;
  weather_icon: string;
}

export interface WeatherForecast {
  location_name: string;
  forecast: DayForecast[];
}

export interface DatabaseStatus {
  migrations: number;
  categories: number;
  itemTemplates: number;
  tripTemplates: number;
}

export type PackingMode = 'outbound' | 'return';
export type TripPhase = 'pre-trip' | 'on-trip' | 'return-packing';

export function eligibleFor(item: TripItem, mode: PackingMode): boolean {
  return mode === 'return' ? item.is_packed || item.is_return_only : !item.is_return_only;
}

export function packedFor(item: TripItem, mode: PackingMode): boolean {
  return mode === 'return' ? item.is_return_packed : item.is_packed;
}
