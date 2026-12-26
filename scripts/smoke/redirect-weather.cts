// Loaded only in the smoke process, before the application's main entry point.
const { app }: typeof import('electron') = require('electron');
const profile = process.env.PACK_MATE_SMOKE_ROOT;
const origin = process.env.PACK_MATE_SMOKE_WEATHER;
if (!profile || !origin) throw new Error('Missing smoke profile or weather fixture');
app.setPath('appData', profile);

const realFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!['geocoding-api.open-meteo.com', 'api.open-meteo.com'].includes(url.hostname)) {
    throw new Error('Unexpected smoke request to ' + url.hostname);
  }
  return realFetch(new URL(url.pathname + url.search, origin), options);
};
