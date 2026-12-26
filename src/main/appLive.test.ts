import type { Client } from '@libsql/client';
import { Context, Effect, Fiber, Layer, ManagedRuntime, Schema } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { TripFileJson } from '../shared/contracts';
import { appLive, dispatch, ipcResult } from './appLive';
import { openDatabase, PackDb } from './database';
import { TemplateService, TripService } from './store';
import { WeatherService } from './weatherService';

const tripInput = {
  name: 'Test trip', template_id: null, travel_mode: 'road_trip', purpose: 'pleasure', climate: 'warm',
  duration: 'weekend', distance: 'near', companions: 'solo', photo_gear_level: 'none', notes: null,
  start_date: null, end_date: null, departure_time: null, return_departure_time: null, destination: null,
} as const;

describe('main service boundaries', () => {
  it('decodes operation names, tuple arity, and field values before any writes', async () => {
    const program = Effect.gen(function*() {
      for (const [method, args] of [
        ['constructor', []],
        ['listTrips', ['extra']],
        ['getTrip', ['1']],
        ['createTrip', [{ ...tripInput, companions: 'everyone' }]],
        ['setPacked', [1, 'outbound', 'true']],
        ['updateItem', [1, { category_id: 1, name: 'Shoes', quantity: 1.5, is_essential: false, notes: null }]],
        ['forecast', [{ name: 'Bad', display_name: 'Bad', latitude: 100, longitude: 0 }, 7, false]],
      ]) {
        expect(yield* Effect.flip(dispatch(method, args))).toMatchObject({ _tag: 'IpcContractError' });
      }
      expect(yield* TripService.use(service => service.listTrips())).toEqual([]);
    });
    await Effect.runPromise(program.pipe(Effect.provide(appLive(null))));
  });

  it('maps typed validation and template failures to public messages', async () => {
    const program = Effect.gen(function*() {
      const invalidTrip = dispatch('createTrip', [{ ...tripInput, start_date: '2026-02-30' }]);
      expect(yield* Effect.flip(invalidTrip)).toMatchObject({ _tag: 'ValidationError' });
      expect(yield* ipcResult(invalidTrip)).toEqual({ error: 'Enter a valid date' });

      const invalidTemplate = dispatch('saveTemplate', [null, {
        category_id: 1, name: 'Broken template', is_essential: false, notes: null, conditions: null, quantity_expression: 'nope',
      }]);
      expect(yield* Effect.flip(invalidTemplate)).toMatchObject({ _tag: 'TemplateError' });
    });
    await Effect.runPromise(program.pipe(Effect.provide(appLive(null))));
  });

  it('rolls back a rejected import and round-trips both packing directions in a new trip', async () => {
    const program = Effect.gen(function*() {
      const trips = yield* TripService;
      const id = yield* trips.createTrip(tripInput);
      yield* trips.addItem(id, 'outbound', { category_id: 1, name: 'Test outbound', quantity: 4, is_essential: true, notes: 'Red' });
      yield* trips.addItem(id, 'return', { category_id: 2, name: 'Test return', quantity: 2, is_essential: false, notes: null });
      yield* trips.setCategoryPacked(id, null, 'outbound', true);
      yield* trips.setCategoryPacked(id, null, 'return', true);
      yield* trips.trackPackingTime(id, 42);

      const json = yield* trips.exportTrip(id);
      const snapshot = yield* Schema.decodeUnknownEffect(TripFileJson)(json);
      const first = snapshot.items[0]!;
      const bad = yield* Schema.encodeEffect(TripFileJson)({ ...snapshot, items: [first, { ...first, category: "Missing category" }] });
      expect(yield* Effect.flip(trips.importTrip(bad))).toMatchObject({ _tag: 'ImportExportError' });
      expect(yield* Effect.flip(trips.importTrip('{"version":2}'))).toMatchObject({ _tag: 'ImportExportError' });
      expect(yield* trips.listTrips()).toHaveLength(1);
      const db = yield* PackDb;
      expect((yield* db.execute('SELECT COUNT(*) AS count FROM trip_items')).rows[0]?.count).toBe(snapshot.items.length);

      const imported = yield* trips.importTrip(json);
      expect(imported).not.toBe(id);
      expect(yield* trips.exportTrip(imported)).toEqual(json);

      const custom = snapshot.items.find(item => item.name === 'Test outbound')!;
      yield* db.execute('UPDATE categories SET name = ? WHERE id = 1', ['Old category']);
      const remapped = yield* db.execute('INSERT INTO categories (name) VALUES (?)', [custom.category]);
      const moved = yield* trips.getTrip(yield* trips.importTrip(json));
      expect(moved.items.find(item => item.name === custom.name)?.category_id).toBe(Number(remapped.lastInsertRowid));
    });
    await Effect.runPromise(program.pipe(Effect.provide(appLive(null))));
  });

  it('normalizes inconsistent packing flags on import and validates direct service mutations', async () => {
    const program = Effect.gen(function*() {
      const trips = yield* TripService;
      const templates = yield* TemplateService;
      const id = yield* trips.createTrip(tripInput);
      const snapshot = yield* Schema.decodeUnknownEffect(TripFileJson)(yield* trips.exportTrip(id));
      const [first, second] = snapshot.items;
      if (!first || !second) throw new Error('Expected at least two items');

      const inconsistent = yield* Schema.encodeEffect(TripFileJson)({
        ...snapshot,
        items: [
          { ...first, is_return_only: true, is_packed: true, is_return_packed: true },
          { ...second, is_return_only: false, is_packed: false, is_return_packed: true },
        ],
      });
      const importedId = yield* trips.importTrip(inconsistent);
      const imported = yield* trips.getTrip(importedId);
      expect(imported.trip).toMatchObject({ total_items: 1, packed_items: 0, return_total: 1, return_packed: 1 });
      const returnOnly = imported.items.find(item => item.is_return_only)!;
      const outbound = imported.items.find(item => !item.is_return_only)!;
      expect(returnOnly).toMatchObject({ is_packed: false, is_return_only: true, is_return_packed: true });
      expect(outbound).toMatchObject({ is_packed: false, is_return_packed: false });

      // Direct service calls must also reject negative/non-integer packing time and normalize blank conditions.
      expect(yield* Effect.flip(trips.trackPackingTime(id, -5))).toMatchObject({ _tag: 'ValidationError' });
      expect(yield* Effect.flip(trips.trackPackingTime(id, 1.5))).toMatchObject({ _tag: 'ValidationError' });
      const category = (yield* templates.listCategories())[0]!;
      yield* templates.saveTemplate(null, {
        category_id: category.id, name: 'Blank conditions test', quantity_expression: '1',
        is_essential: false, notes: null, conditions: '   ',
      });
      const saved = (yield* templates.listTemplates()).find(template => template.name === 'Blank conditions test');
      expect(saved?.conditions).toBeNull();
    });
    await Effect.runPromise(program.pipe(Effect.provide(appLive(null))));
  });

  it('keeps an imported trip readable when its recorded time reaches the integer limit', async () => {
    const program = Effect.gen(function*() {
      const trips = yield* TripService;
      const original = yield* trips.createTrip(tripInput);
      const file = yield* Schema.decodeUnknownEffect(TripFileJson)(yield* trips.exportTrip(original));
      const json = yield* Schema.encodeEffect(TripFileJson)({ ...file, packing_time_seconds: Number.MAX_SAFE_INTEGER });
      const imported = yield* trips.importTrip(json);
      expect(yield* Effect.result(trips.trackPackingTime(imported, 1))).toMatchObject({
        _tag: 'Failure', failure: { _tag: 'ValidationError' },
      });
      expect(yield* trips.listTrips()).toHaveLength(2);
      expect(yield* trips.exportTrip(imported)).toBe(json);
    });
    await Effect.runPromise(program.pipe(Effect.provide(appLive(null))));
  });

  it('closes the client acquired by a managed SQLite layer on disposal', async () => {
    const TestClient = Context.Service<Client>('TestClient');
    const runtime = ManagedRuntime.make(Layer.effect(TestClient, openDatabase(null)));
    const client = await runtime.runPromise(TestClient);
    expect(client.closed).toBe(false);
    await runtime.dispose();
    expect(client.closed).toBe(true);
    await expect(client.execute('SELECT 1')).rejects.toThrow();
  });

  it('interrupts superseded search work and returns the latest result', async () => {
    let cancelled = false;
    const fetcher = vi.fn<typeof fetch>().mockImplementation((input, options) => {
      if (String(input).includes('First')) {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            cancelled = true;
            reject(options.signal?.reason);
          }, { once: true });
        });
      }
      return Promise.resolve(new Response('{"results":[{"name":"Latest","latitude":1,"longitude":2}]}'));
    });
    const program = Effect.gen(function*() {
      const weather = yield* WeatherService;
      const previous = yield* Effect.flip(weather.searchLocations('First')).pipe(Effect.forkChild({ startImmediately: true }));
      expect(yield* weather.searchLocations('Latest')).toEqual([{ name: 'Latest', display_name: 'Latest', latitude: 1, longitude: 2 }]);
      expect(yield* Fiber.join(previous)).toMatchObject({ _tag: 'CancelledError' });
      expect(cancelled).toBe(true);
    });

    await Effect.runPromise(program.pipe(Effect.provide(WeatherService.layer(fetcher))));
  });
});
