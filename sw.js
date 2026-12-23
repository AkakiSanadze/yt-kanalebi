const CACHE = 'ytk-v25';
const SHELL = [
  '/',
  '/index.html',
  '/css/tokens.css',
  '/css/style.css',
  '/assets/fonts/noto-sans-georgian-georgian.woff2',
  '/assets/fonts/noto-sans-georgian-latin.woff2',
  '/js/theme.js',
  '/js/store.js',
  '/js/helpers.js',
  '/js/app.js',
  '/favicon/icon.svg',
  '/favicon/favicon-32x32.png',
  '/favicon/apple-touch-icon.png',
  '/favicon/icon-192.png',
  '/manifest.json',
  '/offline.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Resilient install: one failing asset must not abort the whole SW install.
    await Promise.allSettled(SHELL.map((u) => cache.add(u)));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Only handle same-origin GETs. Third-party assets (ytimg thumbnails etc.)
  // are loaded by the browser directly — routing them through the SW breaks
  // image loading on some platforms (SW-internal cross-origin fetch fails).
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          // waitUntil keeps the worker alive until the cache write finishes.
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/offline.html') : Response.error())))
  );
});
