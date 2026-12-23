/* Offline support: the app and its maths library are cached up front.
   Orbit data is kept by the app itself (localStorage) so it still works offline for a few days.
   After changing app.js, sky.js, launches.js or styles.css, bump ?v= in index.html (and here) and VERSION. */
const VERSION = 'sf-v8';
const SHELL = ['./', 'index.html', 'styles.css?v=5', 'app.js?v=8', 'sky.js?v=4', 'launches.js?v=1', 'photos.js?v=1', 'data/photos.json', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/satellite/common-types.js','vendor/satellite/constants.js','vendor/satellite/dopplerFactor.js','vendor/satellite/ext.js','vendor/satellite/index.js','vendor/satellite/io.js','vendor/satellite/propagation.js','vendor/satellite/propagation/SatRec.js','vendor/satellite/propagation/check-for-decay.js','vendor/satellite/propagation/dpper.js','vendor/satellite/propagation/dscom.js','vendor/satellite/propagation/dsinit.js','vendor/satellite/propagation/dspace.js','vendor/satellite/propagation/gstime.js','vendor/satellite/propagation/initl.js','vendor/satellite/propagation/propagate.js','vendor/satellite/propagation/sgp4.js','vendor/satellite/propagation/sgp4init.js','vendor/satellite/shadow.js','vendor/satellite/sun.js','vendor/satellite/transforms.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('sf-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Same-site files: network first (so updates show at once), falling back to the cache offline.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
