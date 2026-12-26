import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Category, Trip, TripItem } from '../shared/model';
import { createAppSync, createLatestGuard } from './latest';

vi.mock('./api', () => ({ api: {} }));
import { Checklist } from './Checklist';
import { PackingSession } from './PackingSession';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

it('prevents an older out-of-order response from overwriting a newer one', async () => {
  const guard = createLatestGuard();
  let state = 'initial';
  const first = deferred<string>();
  const second = deferred<string>();

  const load = async (pending: Promise<string>) => {
    const isCurrent = guard.next();
    const value = await pending;
    if (isCurrent()) state = value;
  };

  const p1 = load(first.promise);
  const p2 = load(second.promise);
  second.resolve('newer');
  await p2;
  expect(state).toBe('newer');

  first.resolve('stale');
  await p1;
  expect(state).toBe('newer');
});

it('invalidates in-flight loads when switching away from a view', async () => {
  const guard = createLatestGuard();
  let state: string | null = null;
  const pending = deferred<string>();

  const isCurrent = guard.next();
  const task = pending.promise.then(value => { if (isCurrent()) state = value; });
  guard.invalidate();
  pending.resolve('deleted trip');
  await task;

  expect(state).toBeNull();
});

it('does not let a stale reload from Trip A invalidate or overwrite Trip B after navigation', async () => {
  const sync = createAppSync<string, string, string, { trip: { id: number }; label: string }>();
  let detail: { trip: { id: number }; label: string } | null = null;
  let trips: string[] | null = null;

  const tripBDetail = deferred<{ trip: { id: number }; label: string }>();
  const tripAReloadTrips = deferred<string[]>();
  const tripADetailCalled: number[] = [];

  // User navigates to Trip B while Trip A's mutation callback is still pending.
  const loadB = sync.loadTrip(2, {
    getTrip: () => tripBDetail.promise,
    setDetail: value => { detail = value; },
    setDetailError: () => undefined,
  });

  // Trip A's delayed mutation callback triggers reloadTrip(1) after navigation to Trip B.
  const reloadA = sync.reloadTrip(1, {
    getTrip: id => {
      tripADetailCalled.push(id);
      return Promise.resolve({ trip: { id }, label: 'stale A' });
    },
    listTrips: () => tripAReloadTrips.promise,
    setDetail: value => { detail = value; },
    setTrips: value => { trips = value; },
  });

  tripAReloadTrips.resolve(['updated-A', 'B']);
  await reloadA;
  tripBDetail.resolve({ trip: { id: 2 }, label: 'fresh B' });
  await loadB;

  expect(tripADetailCalled).toEqual([]);
  expect(detail).toEqual({ trip: { id: 2 }, label: 'fresh B' });
  expect(trips).toEqual(['updated-A', 'B']);
});

it('keeps categories and templates when a list-only trip reload overtakes initial refresh', async () => {
  const sync = createAppSync<string, string, string, { trip: { id: number } }>();
  let trips: string[] | null = null;
  let categories: string[] = [];
  let templates: string[] = [];
  let detail: { trip: { id: number } } | null = null;

  const initialTrips = deferred<string[]>();
  const initialCategories = deferred<string[]>();
  const initialTemplates = deferred<string[]>();
  const reloadDetail = deferred<{ trip: { id: number } }>();
  const reloadTrips = deferred<string[]>();

  sync.selectTrip(1);

  // Initial refresh starts, but categories and templates resolve slowly.
  const initial = sync.refresh({
    listTrips: () => initialTrips.promise,
    listCategories: () => initialCategories.promise,
    listTripTemplates: () => initialTemplates.promise,
    setTrips: value => { trips = value; },
    setCategories: value => { categories = value; },
    setTemplates: value => { templates = value; },
  });

  // User invokes Pack all on Trip 1 before initial refresh finishes.
  const reload = sync.reloadTrip(1, {
    getTrip: () => reloadDetail.promise,
    listTrips: () => reloadTrips.promise,
    setDetail: value => { detail = value; },
    setTrips: value => { trips = value; },
  });

  reloadDetail.resolve({ trip: { id: 1 } });
  reloadTrips.resolve(['packed-list']);
  await reload;

  // Delayed initial refresh finishes: stale trips must be ignored, while categories and templates must commit.
  initialTrips.resolve(['stale-list']);
  initialCategories.resolve(['Clothing', 'Electronics']);
  initialTemplates.resolve(['Weekend Getaway']);
  await initial;

  expect(detail).toEqual({ trip: { id: 1 } });
  expect(trips).toEqual(['packed-list']);
  expect(categories).toEqual(['Clothing', 'Electronics']);
  expect(templates).toEqual(['Weekend Getaway']);
});

it('disables Guided packing before delayed categories arrive so PackingSession cannot snapshot an empty queue', async () => {
  const sync = createAppSync<Trip, Category, string, { trip: Trip; items: TripItem[] }>();
  let categories: Category[] = [];
  let detail: { trip: Trip; items: TripItem[] } | null = null;

  const trip: Trip = {
    id: 1, name: 'Split load trip', template_id: null, travel_mode: 'road_trip', purpose: 'pleasure',
    climate: 'warm', duration: 'weekend', distance: 'near', companions: 'solo', photo_gear_level: 'none',
    start_date: null, end_date: null, departure_time: null, return_departure_time: null, notes: null,
    destination: null, packing_time_seconds: 0, total_items: 1, packed_items: 0,
    essential_total: 1, essential_packed: 0, return_total: 0, return_packed: 0,
  };
  const items: TripItem[] = [{
    id: 10, category_id: 1, name: 'Socks', quantity: 2, is_essential: true, notes: null,
    is_packed: false, is_return_packed: false, is_return_only: false, is_user_added: false,
  }];

  const initialCategories = deferred<Category[]>();
  const initialTemplates = deferred<string[]>();

  const refresh = sync.refresh({
    listTrips: () => Promise.resolve([trip]),
    listCategories: () => initialCategories.promise,
    listTripTemplates: () => initialTemplates.promise,
    setTrips: () => undefined,
    setCategories: value => { categories = value; },
    setTemplates: () => undefined,
  });

  await sync.loadTrip(1, {
    getTrip: () => Promise.resolve({ trip, items }),
    setDetail: value => { detail = value; },
    setDetailError: () => undefined,
  });

  const renderChecklist = () => renderToStaticMarkup(createElement(Checklist, {
    detail: detail!,
    categories,
    now: new Date(2026, 11, 26, 12, 0),
    unit: 'fahrenheit',
    back: () => undefined,
    edit: () => undefined,
    reload: () => Promise.resolve(),
  }));

  // Before categories arrive, Guided packing must be disabled so PackingSession cannot snapshot an empty queue.
  const beforeHtml = renderChecklist();
  expect(beforeHtml).toMatch(/<button[^>]*disabled=""[^>]*>Guided packing/);

  initialCategories.resolve([{ id: 1, name: 'Clothing', icon: null, item_count: 1 }]);
  initialTemplates.resolve(['Weekend']);
  await refresh;

  // Once categories arrive, Guided packing is enabled and PackingSession queues the unpacked item.
  const afterHtml = renderChecklist();
  expect(afterHtml).toMatch(/<button>Guided packing/);
  const sessionHtml = renderToStaticMarkup(createElement(PackingSession, {
    trip, items, categories, mode: 'outbound', finish: () => undefined,
  }));
  expect(sessionHtml).not.toContain('Everything is packed');
  expect(sessionHtml).toContain('Socks');
});
