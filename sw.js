const CACHE_NAME = 'localizador-cv-shell-v8';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json?v=8',
  './manifest.webmanifest',
  './favicon.ico?v=8',
  './icons/icon-192.png?v=8',
  './icons/icon-512.png?v=8',
  './icons/icon-maskable-192.png?v=8',
  './icons/icon-maskable-512.png?v=8',
  './icons/favicon-48.png?v=8',
  './icons/apple-touch-icon.png?v=8'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // App shell and icons may work offline; cartographic WFS responses are never cached.
  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response.ok && (url.pathname.endsWith('.html') || url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('.webmanifest') || url.pathname.endsWith('.json') || url.pathname.endsWith('.png') || url.pathname.endsWith('.ico'))) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }))
  );
});
