const CACHE_VERSION = 'nrfcc-v2.34.0';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './css/tokens.css',
  './css/layout.css',
  './css/components.css',
  './js/app.js',
  './js/data/airports.js',
  './js/data/presets.js',
  './js/data/zedCarriers.js',
  './js/engine/scoring.js',
  './js/services/storage.js',
  './js/services/gistSync.js',
  './js/services/faaNas.js',
  './js/services/flightSchedule.js',
  './js/services/flightStatus.js',
  './js/services/routeFinder.js',
  './js/services/weather.js',
  './js/ui/clock.js',
  './js/ui/datePicker.js',
  './js/ui/builder.js',
  './js/ui/routeTree.js',
  './js/ui/airportRisk.js',
  './js/ui/modals.js',
  './js/ui/zedDrawer.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Always bypass cache (NetworkOnly) for all /api/* Cloudflare Functions and external live feeds
  if (
    url.pathname.startsWith('/api/') ||
    url.hostname === 'api.github.com' ||
    url.hostname.includes('aviationweather.gov') ||
    url.hostname.includes('faa.gov') ||
    url.hostname.includes('open-meteo.com') ||
    url.hostname.includes('airlabs.co') ||
    url.hostname.includes('aviationstack.com') ||
    url.hostname.includes('rapidapi.com') ||
    url.origin !== self.location.origin
  ) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(() => new Response(JSON.stringify({ ok: false, error: 'Offline' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }))
    );
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', clone));
          return response;
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
