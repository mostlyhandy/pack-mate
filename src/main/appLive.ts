import { Effect, Layer, ManagedRuntime, Schema } from 'effect';
import type { PackMateApi } from '../shared/api';
import { Id, ItemInputSchema, LocationSchema, MaxTripFileSize, Nonnegative, PackingModeSchema, TemplateInputSchema, TripInputSchema } from '../shared/contracts';
import { IpcContractError, type PackDbError, type WeatherError, type TemplateError, type ImportExportError, type ValidationError, type TimeoutError, type CancelledError } from '../shared/errors';
import { PackDb } from './database';
import { TemplateService, TripService } from './store';
import { WeatherService } from './weatherService';

export function appLive(path: string | null, legacy: readonly string[] = []) {
  return Layer.mergeAll(TripService.layer, TemplateService.layer).pipe(
    Layer.provideMerge(PackDb.layer(path, legacy)),
    Layer.merge(WeatherService.layer()),
  );
}

export function makeAppRuntime(path: string | null, legacy: readonly string[] = []) {
  return ManagedRuntime.make(appLive(path, legacy));
}

function procedure<S extends Schema.Constraint, A, E, R>(schema: S, handle: (input: S['Type']) => Effect.Effect<A, E, R>) {
  return (input: unknown) => Schema.decodeUnknownEffect(schema)(input).pipe(
    Effect.mapError(cause => new IpcContractError({ message: 'Invalid arguments for this Pack Mate operation.', cause })),
    Effect.flatMap(handle),
  );
}

const none = Schema.Tuple([]);
const byId = Schema.Tuple([Id]);
const nullableId = Schema.NullOr(Id);

export const dispatch = Effect.fn('PackMate.dispatch')(function*(rawMethod: unknown, args: unknown) {
  const method = yield* Schema.decodeUnknownEffect(Schema.String)(rawMethod).pipe(
    Effect.mapError(cause => new IpcContractError({ message: 'Unknown Pack Mate operation.', cause })),
  );
  if (!Object.hasOwn(operations, method)) return yield* new IpcContractError({ message: 'Unknown Pack Mate operation.' });
  return yield* operations[method as keyof typeof operations](args);
});

const operations = {
  listTrips: procedure(none, () => TripService.use(service => service.listTrips())),
  getTrip: procedure(byId, ([id]) => TripService.use(service => service.getTrip(id))),
  createTrip: procedure(Schema.Tuple([TripInputSchema]), ([input]) => TripService.use(service => service.createTrip(input))),
  updateTrip: procedure(Schema.Tuple([Id, TripInputSchema]), ([id, input]) => TripService.use(service => service.updateTrip(id, input))),
  deleteTrip: procedure(byId, ([id]) => TripService.use(service => service.deleteTrip(id))),
  duplicateTrip: procedure(Schema.Tuple([Id, Schema.String]), ([id, name]) => TripService.use(service => service.duplicateTrip(id, name))),
  trackPackingTime: procedure(Schema.Tuple([Id, Nonnegative]), ([id, seconds]) => TripService.use(service => service.trackPackingTime(id, seconds))),
  setPacked: procedure(Schema.Tuple([Id, PackingModeSchema, Schema.Boolean]), ([id, mode, packed]) =>
    TripService.use(service => service.setPacked(id, mode, packed))),
  setCategoryPacked: procedure(Schema.Tuple([Id, nullableId, PackingModeSchema, Schema.Boolean]), ([id, category, mode, packed]) =>
    TripService.use(service => service.setCategoryPacked(id, category, mode, packed))),
  addItem: procedure(Schema.Tuple([Id, PackingModeSchema, ItemInputSchema]), ([id, mode, input]) =>
    TripService.use(service => service.addItem(id, mode, input))),
  updateItem: procedure(Schema.Tuple([Id, ItemInputSchema]), ([id, input]) => TripService.use(service => service.updateItem(id, input))),
  deleteItem: procedure(byId, ([id]) => TripService.use(service => service.deleteItem(id))),
  listCategories: procedure(none, () => TemplateService.use(service => service.listCategories())),
  listTripTemplates: procedure(none, () => TemplateService.use(service => service.listTripTemplates())),
  listTemplates: procedure(none, () => TemplateService.use(service => service.listTemplates())),
  saveTemplate: procedure(Schema.Tuple([nullableId, TemplateInputSchema]), ([id, input]) => TemplateService.use(service => service.saveTemplate(id, input))),
  deleteTemplate: procedure(byId, ([id]) => TemplateService.use(service => service.deleteTemplate(id))),
  resetTemplates: procedure(none, () => TemplateService.use(service => service.resetTemplates())),
  databaseStatus: procedure(none, () => TemplateService.use(service => service.databaseStatus())),
  searchLocations: procedure(Schema.Tuple([Schema.String]), ([query]) => WeatherService.use(service => service.searchLocations(query))),
  forecast: procedure(Schema.Tuple([LocationSchema, Schema.Int, Schema.Boolean]), ([location, days, preview]) =>
    WeatherService.use(service => service.forecast(location, days, preview))),
  exportTrip: procedure(byId, ([id]) => TripService.use(service => service.exportTrip(id))),
  importTrip: procedure(Schema.Tuple([Schema.String.check(Schema.isMaxLength(MaxTripFileSize))]), ([json]) =>
    TripService.use(service => service.importTrip(json))),
} satisfies { [K in keyof PackMateApi]: (args: unknown) => Effect.Effect<Awaited<ReturnType<PackMateApi[K]>>, unknown, TripService | TemplateService | WeatherService> };

type PublicFailure = PackDbError | WeatherError | TemplateError | ImportExportError | ValidationError | IpcContractError | TimeoutError | CancelledError;

export function ipcResult<A, R>(effect: Effect.Effect<A, PublicFailure, R>) {
  return effect.pipe(Effect.match({
    onSuccess: data => ({ data }),
    onFailure: error => ({
      error: error._tag === 'PackDbError' ? 'Pack Mate could not complete the database operation.' : error.message,
    }),
  }));
}
