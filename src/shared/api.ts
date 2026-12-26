import type {
  Category, DatabaseStatus, ItemInput, ItemTemplate, Location, PackingMode,
  TemplateInput, Trip, TripInput, TripItem, TripTemplate, WeatherForecast,
} from './model';

export interface PackMateApi {
  listTrips(): Promise<Trip[]>;
  getTrip(id: number): Promise<{ trip: Trip; items: TripItem[] }>;
  createTrip(input: TripInput): Promise<number>;
  updateTrip(id: number, input: TripInput): Promise<void>;
  deleteTrip(id: number): Promise<void>;
  duplicateTrip(id: number, name: string): Promise<number>;
  trackPackingTime(id: number, seconds: number): Promise<void>;
  setPacked(id: number, mode: PackingMode, packed: boolean): Promise<void>;
  setCategoryPacked(trip: number, category: number | null, mode: PackingMode, packed: boolean): Promise<void>;
  addItem(trip: number, mode: PackingMode, input: ItemInput): Promise<void>;
  updateItem(id: number, input: ItemInput): Promise<void>;
  deleteItem(id: number): Promise<void>;
  listCategories(): Promise<Category[]>;
  listTripTemplates(): Promise<TripTemplate[]>;
  listTemplates(): Promise<ItemTemplate[]>;
  saveTemplate(id: number | null, input: TemplateInput): Promise<void>;
  deleteTemplate(id: number): Promise<void>;
  resetTemplates(): Promise<void>;
  databaseStatus(): Promise<DatabaseStatus>;
  searchLocations(query: string): Promise<Location[]>;
  forecast(location: Location, days?: number, preview?: boolean): Promise<WeatherForecast>;
  exportTrip(id: number): Promise<string>;
  importTrip(json: string): Promise<number>;
}

// Both transports expose only methods registered by the application.
export function connectApi(invoke: (method: string, args: unknown[]) => Promise<unknown>): PackMateApi {
  function call<K extends keyof PackMateApi>(method: K, ...args: Parameters<PackMateApi[K]>): ReturnType<PackMateApi[K]> {
    return invoke(method, args) as ReturnType<PackMateApi[K]>;
  }

  return {
    listTrips: () => call('listTrips'),
    getTrip: id => call('getTrip', id),
    createTrip: input => call('createTrip', input),
    updateTrip: (id, input) => call('updateTrip', id, input),
    deleteTrip: id => call('deleteTrip', id),
    duplicateTrip: (id, name) => call('duplicateTrip', id, name),
    trackPackingTime: (id, seconds) => call('trackPackingTime', id, seconds),
    setPacked: (id, mode, packed) => call('setPacked', id, mode, packed),
    setCategoryPacked: (trip, category, mode, packed) => call('setCategoryPacked', trip, category, mode, packed),
    addItem: (trip, mode, input) => call('addItem', trip, mode, input),
    updateItem: (id, input) => call('updateItem', id, input),
    deleteItem: id => call('deleteItem', id),
    listCategories: () => call('listCategories'),
    listTripTemplates: () => call('listTripTemplates'),
    listTemplates: () => call('listTemplates'),
    saveTemplate: (id, input) => call('saveTemplate', id, input),
    deleteTemplate: id => call('deleteTemplate', id),
    resetTemplates: () => call('resetTemplates'),
    databaseStatus: () => call('databaseStatus'),
    searchLocations: query => call('searchLocations', query),
    forecast: (location, days, preview) => call('forecast', location, days ?? 7, preview ?? false),
    exportTrip: id => call('exportTrip', id),
    importTrip: json => call('importTrip', json),
  };
}


export function unwrapApiResult(value: unknown): unknown {
  if (!value || typeof value !== 'object') throw new Error('Invalid Pack Mate response');
  if ('error' in value && typeof value.error === 'string') throw new Error(value.error);
  if ('data' in value) return value.data;
  throw new Error('Invalid Pack Mate response');
}
