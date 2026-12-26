/// <reference lib="webworker" />
// Build injects a complete, versioned asset list. Wait for old clients to close
// before switching versions so a loaded page keeps its own JS and CSS.
declare const assets: string[];
declare const version: string;
const worker: ServiceWorkerGlobalScope = globalThis as typeof globalThis & ServiceWorkerGlobalScope;
const scope = worker.registration.scope;
const prefix = 'pack-mate:' + scope + ':';
const cacheName = prefix + version;
// Static hosts redirect index.html to the directory. A redirected cached
// response cannot be used for a subsequent navigation.
const urls = new Set(assets.map(path => path === 'index.html' ? scope : new URL(path, scope).href));
worker.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...urls].map(url => new Request(url, { cache: 'reload' })))));
});
worker.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await worker.clients.claim();
  })());
});
worker.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  const key = url.href === scope + 'index.html' ? scope : url.href;
  if (!urls.has(key)) return;
  event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(key)) ?? fetch(request)));
});
