const CACHE_NAME = 'localizador-cv-shell-v9';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest?v=9',
  './favicon-v9.ico',
  './icons/escudo-localizador-cv-48-v9.png',
  './icons/escudo-localizador-cv-180-v9.png',
  './icons/escudo-localizador-cv-192-v9.png',
  './icons/escudo-localizador-cv-512-v9.png',
  './icons/escudo-localizador-cv-maskable-192-v9.png',
  './icons/escudo-localizador-cv-maskable-512-v9.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('localizador-cv-shell-') && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok && (url.pathname.endsWith('.html') || url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('.webmanifest') || url.pathname.endsWith('.json') || url.pathname.endsWith('.png') || url.pathname.endsWith('.ico'))) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
    }
    return response;
  })));
});
