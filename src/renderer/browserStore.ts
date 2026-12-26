import { Schema } from 'effect';
import defaults from '../main/defaults.json';
import type { PackMateApi } from '../shared/api';
import { ItemInputSchema, MaxTripFileSize, TripFileJson, TripInputSchema } from '../shared/contracts';
import { eligibleFor, type ItemInput, type ItemTemplate, type PackingMode, type TripInput, type TripItem, type TripTemplate } from '../shared/model';
import { generatePackingList } from '../shared/packing';
import { validateQuantity } from '../shared/quantity';
import { parseRules } from '../shared/rules';
import { nameOf, validateTrip } from '../shared/validate';

const categories = defaults.categories.map(([name, icon], index) => ({
  id: index + 1, name: String(name), icon: String(icon),
}));
const presets = defaults.trips.map(([name, travel_mode, purpose, climate, duration, distance, companions, photo_gear_level], index) =>
  ({ id: index + 1, name, travel_mode, purpose, climate, duration, distance, companions, photo_gear_level }) as TripTemplate);

function requireRecord<T>(value: T | undefined): T {
  if (!value) throw new Error('Missing record. Check the file or reopen this list.');
  return value;
}

function builtins(start: number): ItemTemplate[] {
  return defaults.items.map((item, index) => ({
    id: start + index,
    category_id: requireRecord(categories.find(category => category.name === item.category)).id,
    name: item.name, notes: item.notes, quantity_expression: item.expression,
    is_essential: item.essential, conditions: item.conditions, is_user_created: false,
  }));
}

type RecordTrip = { input: TripInput; id: number; items: TripItem[]; seconds: number };
type State = { trips: RecordTrip[]; templates: ItemTemplate[]; next: number };

// Each change reads the latest snapshot and commits atomically, including from another tab.
// Never fall back to an in-memory trip when browser storage is unavailable.
function access<T>(mode: IDBTransactionMode, apply: (state: State) => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('pack-mate', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('packing');
    open.onerror = () => reject(open.error);
    open.onblocked = () => {
      // A blocked open can still succeed later. Never execute a write after reporting failure.
      open.onsuccess = () => open.result.close();
      reject(new Error('Close other Pack Mate windows and try again.'));
    };
    open.onsuccess = () => {
      const db = open.result;
      let transaction: IDBTransaction;
      try {
        transaction = db.transaction('packing', mode);
      } catch (error) {
        reject(error);
        return;
      } finally {
        db.close();
      }
      const store = transaction.objectStore('packing');
      let result: T;
      transaction.onabort = () => reject(transaction.error ?? new Error('Browser storage unavailable. Check your free space.'));
      transaction.oncomplete = () => resolve(result);
      const request = store.get('state');
      request.onsuccess = () => {
        try {
          const state: State = request.result ?? { trips: [], templates: builtins(1), next: defaults.items.length + 1 };
          result = apply(state);
          if (mode === 'readwrite') store.put(state, 'state');
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
    };
  });
}

const read = <T>(fn: (state: State) => T) => access('readonly', fn);
const write = <T>(fn: (state: State) => T) => access('readwrite', fn);
const findTrip = (state: State, id: number) => requireRecord(state.trips.find(trip => trip.id === id));
function findItem(state: State, id: number) {
  for (const trip of state.trips) {
    const item = trip.items.find(item => item.id === id);
    if (item) return item;
  }
  throw new Error('Item not found. Reopen the checklist.');
}

function summary({ input, id, items, seconds }: RecordTrip) {
  const outbound = items.filter(item => eligibleFor(item, 'outbound'));
  const essentials = outbound.filter(item => item.is_essential);
  const returning = items.filter(item => eligibleFor(item, 'return'));
  return { ...input, id, packing_time_seconds: seconds, total_items: outbound.length,
    packed_items: outbound.filter(item => item.is_packed).length,
    essential_total: essentials.length, essential_packed: essentials.filter(item => item.is_packed).length,
    return_total: returning.length, return_packed: returning.filter(item => item.is_return_packed).length };
}

function cleanTrip(input: TripInput) {
  validateTrip(input);
  return Schema.decodeUnknownSync(TripInputSchema)({ ...input, name: nameOf(input.name) });
}

function addTrip(state: State, input: TripInput, items: TripItem[], seconds = 0) {
  const id = state.next++;
  state.trips.unshift({ id, input: cleanTrip(input), items, seconds });
  return id;
}

function cleanItem(input: ItemInput) {
  requireRecord(categories.find(category => category.id === input.category_id));
  return Schema.decodeUnknownSync(ItemInputSchema)({ ...input, name: nameOf(input.name) });
}

function newItem(state: State, input: ItemInput, custom = false, returning = false): TripItem {
  return { ...cleanItem(input), id: state.next++, is_user_added: custom, is_return_only: returning,
    is_packed: false, is_return_packed: false };
}

function pack(item: TripItem, mode: PackingMode, packed: boolean) {
  if (!eligibleFor(item, mode)) return;
  if (mode === 'return') item.is_return_packed = packed;
  else {
    if (!packed || !item.is_packed) item.is_return_packed = false;
    item.is_packed = packed;
  }
}

function checkSize(json: string) {
  if (new TextEncoder().encode(json).length > MaxTripFileSize) throw new Error('This trip file is larger than 2 MB.');
  return json;
}

export const browserStore: Omit<PackMateApi, 'forecast' | 'searchLocations'> = {
  listTrips: () => read(state => state.trips.map(summary)),
  getTrip: id => read(state => {
    const trip = findTrip(state, id);
    const items = trip.items.sort((a, b) => Number(b.is_essential) - Number(a.is_essential) || a.name.localeCompare(b.name));
    return { trip: summary(trip), items };
  }),
  createTrip: input => write(state => addTrip(state, input,
    generatePackingList(input, state.templates).map(item => newItem(state, item)))),
  updateTrip: (id, input) => write(state => { findTrip(state, id).input = cleanTrip(input); }),
  deleteTrip: id => write(state => { state.trips = state.trips.filter(trip => trip.id !== id); }),
  duplicateTrip: (id, name) => write(state => {
    const { input, items } = findTrip(state, id);
    return addTrip(state, { ...input, name, start_date: null, end_date: null,
      departure_time: null, return_departure_time: null, destination: null },
    items.filter(item => !item.is_return_only).map(item => newItem(state, item, item.is_user_added)));
  }),
  trackPackingTime: (id, seconds) => write(state => {
    const trip = findTrip(state, id);
    if (!Number.isSafeInteger(trip.seconds + seconds) || seconds < 0) throw new Error('Invalid packing time.');
    trip.seconds += seconds;
  }),
  setPacked: (id, mode, packed) => write(state => pack(findItem(state, id), mode, packed)),
  setCategoryPacked: (id, category, mode, packed) => write(state => {
    for (const item of findTrip(state, id).items) {
      if (category === null || category === item.category_id) pack(item, mode, packed);
    }
  }),
  addItem: (id, mode, input) => write(state => {
    findTrip(state, id).items.push(newItem(state, input, true, mode === 'return'));
  }),
  updateItem: (id, input) => write(state => { Object.assign(findItem(state, id), cleanItem(input)); }),
  deleteItem: id => write(state => {
    const trip = requireRecord(state.trips.find(trip => trip.items.some(item => item.id === id)));
    trip.items = trip.items.filter(item => item.id !== id);
  }),
  listCategories: () => read(state => categories.map(category =>
    ({ ...category, item_count: state.templates.filter(item => item.category_id === category.id).length }))),
  listTripTemplates: async () => presets,
  listTemplates: () => read(state => state.templates.sort((a, b) => a.category_id - b.category_id || a.name.localeCompare(b.name))),
  saveTemplate: (id, input) => write(state => {
    validateQuantity(input.quantity_expression);
    const conditions = input.conditions?.trim() ? input.conditions : null;
    parseRules(conditions);
    const clean = { ...input, conditions, name: nameOf(input.name) };
    if (id === null) state.templates.push({ ...clean, id: state.next++, is_user_created: true });
    else Object.assign(requireRecord(state.templates.find(item => item.id === id)), clean);
  }),
  deleteTemplate: id => write(state => {
    const template = requireRecord(state.templates.find(item => item.id === id));
    if (!template.is_user_created) throw new Error('Only user-created templates can be deleted');
    state.templates = state.templates.filter(item => item.id !== id);
  }),
  resetTemplates: () => write(state => {
    state.templates = builtins(state.next);
    state.next += state.templates.length;
  }),
  databaseStatus: () => read(state => ({ migrations: 1, categories: categories.length,
    itemTemplates: state.templates.length, tripTemplates: presets.length })),
  exportTrip: id => read(state => {
    const { input, items, seconds } = findTrip(state, id);
    const preset = input.template_id === null ? null : requireRecord(presets.find(p => p.id === input.template_id)).name;
    return checkSize(Schema.encodeSync(TripFileJson)({
      version: 1, trip: { ...input, preset }, packing_time_seconds: seconds,
      items: items.map(item => ({ ...item, category: requireRecord(categories.find(c => c.id === item.category_id)).name })),
    }));
  }),
  importTrip: json => write(state => {
    checkSize(json);
    const file = Schema.decodeUnknownOption(TripFileJson)(json);
    if (file._tag === 'None') throw new Error('Choose a valid Pack Mate trip file.');
    const { trip, items, packing_time_seconds } = file.value;
    const template_id = trip.preset === null ? null : requireRecord(presets.find(p => p.name === trip.preset)).id;
    return addTrip(state, { ...trip, template_id }, items.map(item => {
      const category_id = requireRecord(categories.find(c => c.name === item.category)).id;
      const is_packed = !item.is_return_only && item.is_packed;
      return { ...newItem(state, { ...item, category_id }, item.is_user_added, item.is_return_only), is_packed,
        is_return_packed: (is_packed || item.is_return_only) && item.is_return_packed };
    }), packing_time_seconds);
  }),
};
