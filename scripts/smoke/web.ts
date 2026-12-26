import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit, type Page } from 'playwright-core';
import { preview } from 'vite';
import { Schema } from 'effect';
import { TripFileJson } from '../../src/shared/contracts';

const engine = process.env.PACK_MATE_WEBKIT ? webkit : chromium;
const browser = await engine.launch();
const site = await preview({
  configFile: 'vite.web.config.ts', base: '/packing/', preview: { port: 0 },
  plugins: [{
    name: 'canonical-index-redirect',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/packing/index.html') return next();
        res.writeHead(307, { Location: '/packing/' }).end();
      });
    },
  }],
});
const errors: string[] = [];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const viewport = { width: 375, height: 812 };

async function checkLayout(page: Page, step: string) {
  const overflow = await page.locator('.workspace, dialog, .checklist, .trips-table').evaluateAll(nodes =>
    nodes.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => [el.className, el.scrollWidth, el.clientWidth]));
  if (process.env.PACK_MATE_SHOTS) await page.screenshot({ path: process.env.PACK_MATE_SHOTS + '/' + step + '.png' });
  assert.deepEqual(overflow, [], step + ' should fit the screen');
  const title = await page.locator('.trip-head h1').first().count();
  if (title) {
    const heading = await page.locator('.trip-head h1').boundingBox();
    const actions = await page.locator('.trip-head .page-actions').boundingBox();
    assert(heading && actions && heading.y + heading.height <= actions.y, 'Checklist actions overlap the title');
  }
}

try {
  const url = site.resolvedUrls?.local[0];
  assert(url);
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  context.setDefaultTimeout(6000);
  context.on('page', page => {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByText('No trips yet').waitFor();
  await page.getByText('Ready offline', { exact: false }).waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.reload();
  await page.getByText('No trips yet').waitFor();
  await checkLayout(page, 'home');
  await button(page, 'New trip').tap();
  const preset = 'Weekend Getaway (Carry-On)';
  await page.getByLabel('Trip template').selectOption({ label: preset });
  await checkLayout(page, 'details');
  await button(page, 'Next').tap();
  await button(page, 'Next').tap();
  await page.getByRole('dialog').getByRole('button', { name: 'Create trip' }).tap();
  await page.getByRole('heading', { name: preset }).waitFor();
  await checkLayout(page, 'trip');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.getByRole('checkbox', { name: 'Pack Wallet', exact: true }).check();
  await page.locator('.checklist-progress').getByText('1/109', { exact: true }).waitFor();
  await button(page, 'Return packing').tap();
  await page.getByRole('checkbox', { name: 'Pack Wallet', exact: true }).check();
  await page.locator('.checklist-progress').getByText('1/1', { exact: true }).waitFor();
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto(url);
  await reopened.locator('.trip-link').first().waitFor();
  await checkLayout(reopened, 'reopened');
  await reopened.locator('.trip-link').filter({ hasText: preset }).tap();
  await button(reopened, 'Return packing').tap();
  await reopened.locator('.checklist-progress').getByText('1/1', { exact: true }).waitFor();
  const download = reopened.waitForEvent('download');
  await button(reopened, 'Export trip').tap();
  const buffer = await readFile(await (await download).path());
  const exported = Schema.decodeUnknownSync(TripFileJson)(buffer.toString());
  assert.equal(exported.items.find(item => item.name === 'Wallet')?.is_return_packed, true);

  const other = await browser.newPage({ viewport: { width: 320, height: 640 }, isMobile: true });
  await other.goto(url);
  await other.getByText('No trips yet').waitFor();
  const file = other.getByLabel('Pack Mate trip file');
  const invalid = JSON.stringify({ ...exported, items: [...exported.items, { ...exported.items[0], category: 'Missing category' }] });
  await file.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(invalid) });
  await other.getByRole('alert').waitFor();
  await other.reload();
  await other.getByText('No trips yet').waitFor();
  await file.setInputFiles({ name: 'trip.json', mimeType: 'application/json', buffer });
  await other.getByRole('heading', { name: preset }).waitFor();
  await checkLayout(other, 'restored');
  await button(other, 'Return packing').click();
  await other.locator('.checklist-progress').getByText('1/1', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Mobile production app passed offline restart, packing and trip file transfer.');
} finally {
  await browser.close();
  await site.close();
}
