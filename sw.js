const CACHE_NAME = 'stand-sport-v1.1.1';
const CORE_ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/app.mjs',
  './js/config.mjs',
  './js/geometry.mjs',
  './js/calibration.mjs',
  './js/exercises.mjs',
  './js/counter.mjs',
  './js/tracker.mjs',
  './js/player.mjs',
  './js/session.mjs',
  './js/storage.mjs',
  './js/camera.mjs',
  './js/guides.mjs',
  './vendor/tasks-vision/vision_bundle.mjs',
  './vendor/tasks-vision/wasm/vision_wasm_internal.js',
  './vendor/tasks-vision/wasm/vision_wasm_internal.wasm',
  './models/pose_landmarker_full.task',
  './models/pose_landmarker_lite.task',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('stand-sport-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: url.pathname.endsWith('/') || url.pathname.endsWith('/index.html') }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
