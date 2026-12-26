import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Schema } from 'effect';
import { TripFileJson } from '../../src/shared/contracts';
import { localDate } from '../../src/shared/dates';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';

const root = await mkdtemp(join(tmpdir(), 'pack-mate-electron-'));
const departure = new Date();
departure.setDate(departure.getDate() + 2);
const returning = new Date(departure);
returning.setDate(returning.getDate() + 2);
const requests = new EventEmitter();
let searches = 0;
const weather = createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname === '/v1/search') {
    const query = url.searchParams.get('name');
    if (query === 'Slow') {
      requests.emit('slow-start');
      response.on('close', () => requests.emit('slow-stop'));
      return;
    }
    if (query === 'Offline') return response.writeHead(400).end();
    if (query !== 'Chicago') return response.writeHead(404).end();
    if (++searches === 1) return response.writeHead(503).end();
    return response.end(JSON.stringify({ results: [{ name: 'Chicago', country: 'US', latitude: 41.9, longitude: -87.6 }] }));
  }
  if (url.pathname !== '/v1/forecast') return response.writeHead(404).end();
  response.end(JSON.stringify({ daily: { time: [localDate(departure)], temperature_2m_min: [12], temperature_2m_max: [23],
    precipitation_probability_max: [17], weather_code: [2] } }));
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true }).waitFor();
const tripName = 'Weekend Getaway (Carry-On)';
const templateName = 'Smoke packing cube';
const exportFile = join(root, 'trip.json');
const errors: string[] = [];

async function exportFileFrom(page: Page, app: ElectronApplication) {
  // Electron owns the native download. Supply its save path and wait for the disk write.
  const receipt = await app.evaluateHandle(({ session }, path) => ({
    done: new Promise<string>(complete => {
      const timer = setTimeout(() => complete('timed out'), 10_000);
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(path);
        item.once('done', (_event, state) => { clearTimeout(timer); complete(state); });
      });
    }),
  }), exportFile);
  try {
    await button(page, 'Export trip').click();
    assert.equal(await receipt.evaluate(result => result.done), 'completed');
  } finally {
    await receipt.dispose();
  }
  return readFile(exportFile, 'utf8');
}

async function importFileInto(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Import trip').click();
  await (await chooser).setFiles(file);
}

async function searchWeather(page: Page) {
  const destination = page.getByPlaceholder('Search cities');
  await destination.fill('Offline');
  await page.getByRole('alert').filter({ hasText: 'HTTP 400' }).waitFor();
  const started = once(requests, 'slow-start', { signal: AbortSignal.timeout(10_000) });
  await destination.fill('Slow');
  await started;
  const cancelled = once(requests, 'slow-stop', { signal: AbortSignal.timeout(10_000) });
  await destination.fill('Chicago');
  await cancelled;
  await button(page, 'Chicago, US').click();
  await page.getByRole('region', { name: 'Destination forecast' }).getByText('17% rain').waitFor();
  assert.equal(searches, 2, 'The search should retry once after HTTP 503');
}

async function createTrips(page: Page) {
  await page.getByTitle('Packing rules', { exact: true }).click();
  await button(page, 'New template').click();
  await page.getByLabel('Template name').fill(templateName);
  await page.getByLabel('Quantity expression').fill('2');
  await button(page, 'Save template').click();
  await page.getByText(templateName, { exact: true }).waitFor();

  const presets = [
    [tripName, 109], ['Business Trip', 119], ['Beach Vacation', 131], ['Winter Ski Trip', 130],
    ['Family Road Trip', 151], ['Photography Assignment', 153], ['Quick Road Trip', 129],
  ] as const;
  for (const [name, standardItems] of presets) {
    await page.getByTitle('Trips', { exact: true }).click();
    await button(page, 'New trip').click();
    await page.getByLabel('Trip template').selectOption({ label: name });
    if (name === tripName) {
      await page.getByLabel('Departure date').fill(localDate(departure));
      await page.getByLabel('Return date').fill(localDate(returning));
      await searchWeather(page);
    }
    await button(page, 'Next').click();
    await button(page, 'Next').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Create trip' }).click();
    await heading(page, name);
    const progress = page.getByRole('progressbar', { name: 'Packing progress' });
    assert.equal(await progress.getAttribute('max'), String(standardItems + 1), name);
  }
  await page.getByTitle('Packing rules', { exact: true }).click();
  await button(page, 'Reset defaults').click();
  await button(page, 'Reset templates').click();
  await page.getByText('196 item templates', { exact: false }).waitFor();
  assert.equal(await page.getByText(templateName, { exact: true }).count(), 0);
  await button(page, tripName).click();
  await heading(page, tripName);
  assert.equal(await page.locator('.item-row').filter({ hasText: templateName }).locator('.qty').textContent(), '2');
}

async function packTrip(page: Page) {
  await button(page, 'Guided packing').click();
  await button(page, 'Pack item').click();
  await page.getByText('Streak 1').waitFor();
  await page.locator('.session-stats > span').filter({ hasText: /[1-9]\d*s$/ }).waitFor();
  await button(page, 'Exit session').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const cube = page.getByRole('checkbox', { name: 'Pack ' + templateName, exact: true });
  await cube.check();
  await page.locator('.checklist-progress').getByText('2/110', { exact: true }).waitFor();
  await button(page, 'Return packing').click();
  await cube.check();
  await button(page, 'Add item').click();
  await page.getByLabel('Item name').fill('Return postcard');
  await page.getByLabel('Quantity').fill('3');
  await button(page, 'Save item').click();
  await page.getByRole('checkbox', { name: 'Pack Return postcard' }).check();
  await page.locator('.checklist-progress').getByText('2/3', { exact: true }).waitFor();
  await button(page, 'Outbound packing').click();
  assert.equal(await page.getByRole('checkbox', { name: 'Pack Return postcard' }).count(), 0);
}

async function runSession(origin: string, action: (page: Page, app: ElectronApplication) => Promise<void>) {
  const app = await _electron.launch({
    chromiumSandbox: true,
    args: ['-r', resolve('scripts/smoke/redirect-weather.cts'), '--user-data-dir=' + join(root, 'profile'),
      ...(process.platform === 'linux' ? ['--ozone-platform=x11'] : []), '.'],
    env: { ...process.env, ELECTRON_RENDERER_URL: '', XDG_DATA_HOME: root,
      PACK_MATE_SMOKE_ROOT: root, PACK_MATE_SMOKE_WEATHER: origin },
    timeout: 20_000,
  });
  const child = app.process();
  const exited = once(child, 'exit');
  try {
    app.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const page = await app.firstWindow({ timeout: 15_000 });
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await heading(page, 'Trips');
    assert.match(page.url(), /^file:\/\//);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(760, 560));
    await page.waitForFunction(() => innerWidth === 760 && innerHeight === 560);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 760);
    await page.getByTitle('Settings', { exact: true }).click();
    await heading(page, 'Settings');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1200, 800));
    await page.waitForFunction(() => innerWidth === 1200 && innerHeight === 800);
    await action(page, app);
  } finally {
    const watchdog = setTimeout(() => child.kill('SIGKILL'), 15_000);
    try {
      await app.close();
      assert.deepEqual(await exited, [0, null], 'Electron should quit cleanly');
    } finally {
      clearTimeout(watchdog);
    }
  }
}

try {
  weather.listen(0, '127.0.0.1');
  await once(weather, 'listening');
  const address = weather.address();
  assert(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  let original = '';
  let originalUrl = '';
  let importedUrl = '';
  await runSession(origin, async (page, app) => {
    await button(page, 'Dark').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    await button(page, 'Light').click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await button(page, 'Celsius').click();
    await createTrips(page);
    await packTrip(page);
    originalUrl = page.url();
    original = await exportFileFrom(page, app);
    assert(Schema.decodeUnknownSync(TripFileJson)(original).packing_time_seconds > 0);
    await button(page, 'Back to trips').click();
    await importFileInto(page, { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await page.getByRole('alert').filter({ hasText: 'valid Pack Mate trip file' }).waitFor();
    assert.equal(await page.locator('.trip-record').count(), 7);
    await importFileInto(page, exportFile);
    await heading(page, tripName);
    importedUrl = page.url();
    assert.notEqual(importedUrl, originalUrl);
    assert.equal(await exportFileFrom(page, app), original);
  });
  await runSession(origin, async (page, app) => {
    assert.equal(await button(page, 'Light').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.evaluate(() => localStorage.getItem('theme')), 'light');
    assert.equal(await button(page, 'Celsius').getAttribute('aria-pressed'), 'true');
    await page.getByTitle('Trips', { exact: true }).click();
    await page.getByText('8 trips', { exact: true }).waitFor();
    const copies = page.locator('.trip-link').filter({ hasText: tripName });
    assert.equal(await copies.count(), 2);
    const urls = [];
    for (let index = 0; index < 2; index++) {
      await copies.nth(index).click();
      await heading(page, tripName);
      urls.push(page.url());
      assert.equal(await exportFileFrom(page, app), original);
      assert.equal(await page.getByRole('checkbox', { name: 'Pack ' + templateName }).isChecked(), true);
      await button(page, 'Return packing').click();
      assert.equal(await page.getByRole('checkbox', { name: 'Pack Return postcard' }).isChecked(), true);
      await button(page, 'Back to trips').click();
    }
    assert.deepEqual(urls.sort(), [originalUrl, importedUrl].sort());

    const file = Schema.decodeUnknownSync(TripFileJson)(original);
    const limit = Schema.encodeSync(TripFileJson)({ ...file, packing_time_seconds: Number.MAX_SAFE_INTEGER });
    await importFileInto(page, { name: 'time-limit.json', mimeType: 'application/json', buffer: Buffer.from(limit) });
    await heading(page, tripName);
    await button(page, 'Guided packing').click();
    await page.locator('.session-stats > span').filter({ hasText: /h / }).waitFor();
    // The app records whole seconds when the session ends.
    await page.waitForFunction(started => Date.now() - started >= 1000, Date.now());
    await button(page, 'Exit session').click();
    await page.getByRole('alert').filter({ hasText: 'Could not add packing time' }).waitFor();
    await button(page, 'Leave without saving time').click();
    assert.equal(await exportFileFrom(page, app), limit);
  });
  assert.deepEqual(errors, [], 'Main and renderer errors');
  console.log('Passed seven presets, template reset, both checklists, weather recovery and cancellation, trip files, appearance, resize and cold restart.');
} finally {
  weather.closeAllConnections();
  weather.close();
  await rm(root, { recursive: true, force: true });
}
