const CACHE_NAME = 'localizador-cv-shell-v72';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=72',
  './app.js?v=72',
  './manifest.json?v=72',
  './manifest.webmanifest?v=72',
  './favicon.ico',
  './favicon-v10.ico',
  './caminos-alicante.json?v=72'
];
const ICON_ASSETS = [
  './localizador-cv-icon-32-v10.png',
  './localizador-cv-icon-48-v10.png',
  './localizador-cv-icon-180-v10.png',
  './localizador-cv-icon-192-v10.png',
  './localizador-cv-icon-512-v10.png',
  './localizador-cv-icon-maskable-192-v10.png',
  './localizador-cv-icon-maskable-512-v10.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(CORE_ASSETS);
    // Missing optional icons must never prevent the application shell from installing.
    await Promise.all(ICON_ASSETS.map(path => cache.add(path).catch(() => undefined)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith('localizador-cv-shell-') && key !== CACHE_NAME)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && /\.(html|css|js|webmanifest|json|png|ico)$/.test(url.pathname)) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
    }
    return response;
  })());
});
