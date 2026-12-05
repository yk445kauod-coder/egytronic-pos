// Offline shell: same-origin GET requests are served from cache first, falling back to the network.
// The till has no server: all data is kept in the browser (IndexedDB), so nothing here talks to an API.
// All paths are relative to this file, so the app works at the site root and under a subpath.
const CACHE = 'egytronic-pos-v7';
const BASE = new URL('./', self.location.href);
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/i18n.js', 'js/store.js',
  'js/core/money.js', 'js/core/invoice.js', 'js/core/ids.js', 'js/core/tabs.js', 'js/core/auth.js',
  'js/core/access.js', 'js/core/backup.js', 'js/core/cafe.js', 'js/core/barcode.js', 'js/core/receipt.js', 'js/core/escpos.js', 'js/core/raster.js', 'js/core/printer.js', 'js/printers.js', 'js/raster-canvas.js', 'manifest.webmanifest']
  .map((p) => new URL(p, BASE).href);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request).then((hit) => {
    if (hit) return hit;
    return fetch(e.request).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(new URL('index.html', BASE).href));
  }));
});
