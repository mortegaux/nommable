/**
 * Nommable Service Worker
 * Implements a "Network First" strategy for API reads and "Cache First" for static assets.
 */

const STATIC_CACHE = 'nommable-static-v1';
const DATA_CACHE = 'nommable-data-v1';

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/favicon-32x32.png',
  '/favicon-16x16.png',
  '/apple-touch-icon.png',
  '/logo.png',
  '/manifest.webmanifest',
];

// API paths that are safe to cache for offline read
const CACHEABLE_API_PATHS = [
  '/api/recipes',
  '/api/meal-plans',
  '/api/pantry',
  '/api/shopping-lists',
  '/api/preferences',
];

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== STATIC_CACHE && name !== DATA_CACHE) {
            return caches.delete(name);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;

  // API Requests
  if (url.pathname.startsWith('/api')) {
    // Only cache "read" endpoints to avoid caching mutations or sensitive AI calls
    const isCacheable = CACHEABLE_API_PATHS.some((path) => url.pathname.startsWith(path));

    if (isCacheable) {
      event.respondWith(
        fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const responseToCache = networkResponse.clone();
              caches.open(DATA_CACHE).then((cache) => {
                cache.put(request, responseToCache);
              });
            }
            return networkResponse;
          })
          .catch(() => caches.match(request))
      );
      return;
    }
    // Non-cacheable API calls (like AI generation) go network-only
    return;
  }

  // Static Assets: Cache First
  event.respondWith(
    caches.match(request).then((response) => {
      return response || fetch(request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseToCache = networkResponse.clone();
          caches.open(STATIC_CACHE).then((cache) => {
            cache.put(request, responseToCache);
          });
        }
        return networkResponse;
      });
    })
  );
});
