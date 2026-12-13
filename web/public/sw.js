/*
 * FlashNode Web service worker (hand written, no libraries).
 *  - app shell + hashed assets are precached at install (the build fills in the list and the version);
 *  - HTML navigations and the firmware catalog: network first, cached copy when offline;
 *  - everything else from this origin (assets, icons, firmware images): cache first;
 *  - cross-origin and non-GET requests are never touched; opaque / error responses are never cached.
 */
const CACHE = '__CACHE_VERSION__';
const PRECACHE = /*__PRECACHE__*/ [];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('flashnode-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// A new build waits until the page asks for it ("Reload" in the update banner), so a running flash or an open
// editor is never swapped out under the user. Only pages of this origin can post to the worker.
// The page also asks which build this worker is (its cache name), to tell its own build from a newer one.
self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'skip-waiting') self.skipWaiting();
  else if (type === 'build' && event.ports && event.ports[0]) event.ports[0].postMessage({ build: CACHE });
});

function cacheable(response) {
  return response && response.status === 200 && response.type === 'basic';
}

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (cacheable(response)) await cache.put(cacheKey, response.clone());
    return response;
  } catch (error) {
    const hit = (await cache.match(cacheKey)) || (await cache.match('/'));
    if (hit) return hit;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (cacheable(response)) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, '/'));
  } else if (url.pathname === '/firmware/catalog.json') {
    event.respondWith(networkFirst(request, request.url));
  } else {
    event.respondWith(cacheFirst(request));
  }
});
