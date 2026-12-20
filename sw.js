// Caches the app so it opens without internet; map tiles are cached as you view them.
const APP = 'dash-v1', TILES = 'dash-tiles-v1', MAX_TILES = 3000;
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'manifest.json', 'icon-192.png', 'icon-512.png',
  'leaflet/leaflet.css', 'leaflet/leaflet.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname.endsWith('basemaps.cartocdn.com')) {          // map tiles: cache first
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request); if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) { c.put(e.request, r.clone()); c.keys().then(ks => { if (ks.length > MAX_TILES) ks.slice(0, ks.length - MAX_TILES).forEach(k => c.delete(k)); }); }
      return r;
    }));
  } else if (u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com/.test(u.hostname)) { // app files: network first, fall back to cache
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cl = r.clone(); caches.open(APP).then(c => c.put(e.request, cl)); } return r; })
      .catch(() => caches.match(e.request, {ignoreSearch: true})));
  }
});
