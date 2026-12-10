const CACHE = 'ytk-v4';
const SHELL = [
  './',
  'index.html',
  'css/tokens.css',
  'css/style.css',
  'js/theme.js',
  'js/store.js',
  'js/app.js',
  'manifest.json',
  'offline.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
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
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  const isThumb = url.hostname.endsWith('ytimg.com');
  if (!isThumb && url.origin !== location.origin) return;

  // Thumbnails are immutable per video id — serve from cache first.
  if (isThumb) {
    const report = (msg) => self.clients.matchAll().then((cls) => cls.forEach((c) => c.postMessage({ dbg: msg })));
    event.respondWith(
      (async () => {
        try {
          const hit = await caches.match(event.request);
          if (hit) return hit;
          const response = await fetch(event.request);
          if (response.ok || response.type === 'opaque') {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch((e) => report('put: ' + e));
          }
          return response;
        } catch (e) {
          report('thumb-fetch: ' + (e && e.message) + ' ' + new URL(event.request.url).hostname);
          throw e;
        }
      })()
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || caches.match('offline.html')))
  );
});
