import { Effect } from 'effect';
import type { PackMateApi } from '../shared/api';
import { openMeteo } from '../shared/weather';
import { browserStore } from './browserStore';

declare global {
  interface Window { packMate?: PackMateApi }
}

const weather = openMeteo();
export const api: PackMateApi = window.packMate ?? {
  ...browserStore,
  searchLocations: query => Effect.runPromise(weather.search(query)),
  forecast: (location, days) => Effect.runPromise(weather.forecast(location, days)),
};
