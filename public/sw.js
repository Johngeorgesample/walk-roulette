// Keeps the app itself openable with no signal. Map tiles and spins still need a connection.
const CACHE = 'walk-roulette-v1';
const SLOW_MS = 3000;
// Hosts may send `Vary: Origin`, which would hide saved files from the page's own requests.
const IGNORE_VARY = { ignoreVary: true };

async function cacheShell() {
  const cache = await caches.open(CACHE);
  const html = await (await fetch('/', { cache: 'reload' })).text();
  // The page that installs this worker loaded its files before the worker could see them.
  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(([, url]) => url);
  await cache.addAll(['/', ...assets]);
}

async function fetchAndKeep(request, key = request) {
  const response = await fetch(request);
  if (response.ok) (await caches.open(CACHE)).put(key, response.clone());
  return response;
}

// A weak signal can hang for a long time, so the saved copy wins after a few seconds.
async function page(request) {
  const saved = await caches.match('/', IGNORE_VARY);
  const fresh = fetchAndKeep(request, '/');
  if (!saved) return fresh;
  const giveUp = new Promise((resolve) => setTimeout(resolve, SLOW_MS, saved));
  return Promise.race([fresh.catch(() => saved), giveUp]);
}

self.addEventListener('install', (event) => event.waitUntil(cacheShell().then(() => self.skipWaiting())));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') return event.respondWith(page(request));
  event.respondWith(caches.match(request, IGNORE_VARY).then((saved) => saved ?? fetchAndKeep(request)));
});
