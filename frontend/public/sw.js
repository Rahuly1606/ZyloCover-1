/* global self, caches, fetch, URL */
const cacheName = 'zylo-public-guide-v1';
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(cacheName).then((cache) => cache.add('/guide.html')),
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (
    req.method !== 'GET' ||
    req.mode !== 'navigate' ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/')
  )
    return;
  event.respondWith(
    fetch(req).catch(async () => {
      const cache = await caches.open(cacheName);
      return cache.match('/guide.html');
    }),
  );
});
