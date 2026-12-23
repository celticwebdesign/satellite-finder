/* Offline support: the app and its maths library are cached up front.
   Orbit data is kept by the app itself (localStorage) so it still works offline for a few days.
   After changing app.js, sky.js, launches.js or styles.css, bump ?v= in index.html (and here) and VERSION. */
const VERSION = 'sf-v14';
const SHELL = ['./', 'index.html', 'styles.css?v=9', 'app.js?v=14', 'sky.js?v=5', 'launches.js?v=1', 'photos.js?v=1', 'tonight.js?v=1', 'planets.js?v=1', 'alerts.js?v=4', 'data/photos.json', 'manifest.webmanifest',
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

// Launch alerts, sent by the helper in worker/. An alert must always be shown, even if the message can't be read.
self.addEventListener('push', (e) => {
  let m = {}; try { m = e.data.json(); } catch { /* shown in general words below */ }
  const time = m.net ? new Date(m.net).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const mins = m.net ? Math.max(1, Math.round((m.net - Date.now()) / 60e3)) : 0;
  const at = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (m.pass) {
    e.waitUntil(self.registration.showNotification(`${m.name} passes over in ${Math.max(1, Math.round((m.at - Date.now()) / 60e3))} min`,
      { body: `${at(m.at)} to ${at(m.to)}. Look ${m.from}, moving to ${m.dir}, up to ${m.el}° high. Best with a clear sky.`, icon: 'icons/icon-192.png', tag: `pass-${m.sat}` }));
    return;
  }
  const title = m.test ? 'Launch alerts are working' : m.net ? `${m.mission || 'Rocket launch'} in ${mins} min` : 'A rocket launch is coming up';
  const body = m.test ? 'You’ll get one of these about an hour before a launch you pick.'
    : m.net ? [`${m.moved ? 'New time: l' : 'L'}ift-off at ${time}${m.status === 'Hold' ? ' (on hold)' : m.status === 'TBC' ? ' (to be confirmed)' : ''}`, m.rocket, m.place].filter(Boolean).join(' · ') : 'Open Sat Finder for the details.';
  e.waitUntil(self.registration.showNotification(title, { body, icon: 'icons/icon-192.png', tag: m.id || 'test' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL('./#launches', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => (ws.length ? ws[0].focus().then((w) => w.navigate(url)).catch(() => {}) : self.clients.openWindow(url))));
});
