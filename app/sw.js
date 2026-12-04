/* Service worker: keeps the app shell (code, style, fonts, unit text) available offline.
 * The large .pmtiles map files are NOT handled here; offline.js stores those. */
const VERSION = 'ee1f1e5183';
const SHELL_CACHE = `gcgeo-shell-${VERSION}`;
const FILES = [
 "./",
 "app.css",
 "app.js",
 "data/manifest.json",
 "data/units.json",
 "fonts/FGDCGeoAge Regular/0-255.pbf",
 "fonts/FGDCGeoAge Regular/256-511.pbf",
 "fonts/FGDCGeoAge Regular/8192-8447.pbf",
 "fonts/Noto Sans Italic/0-255.pbf",
 "fonts/Noto Sans Italic/256-511.pbf",
 "fonts/Noto Sans Italic/8192-8447.pbf",
 "fonts/Noto Sans Medium/0-255.pbf",
 "fonts/Noto Sans Medium/256-511.pbf",
 "fonts/Noto Sans Medium/8192-8447.pbf",
 "fonts/Noto Sans Regular/0-255.pbf",
 "fonts/Noto Sans Regular/256-511.pbf",
 "fonts/Noto Sans Regular/8192-8447.pbf",
 "fonts/fgdcgeoage.ttf",
 "icons/apple-touch-icon.png",
 "icons/icon-192.png",
 "icons/icon-512.png",
 "index.html",
 "manifest.webmanifest",
 "offline.js",
 "style.json",
 "vendor/maplibre-gl.css",
 "vendor/maplibre-gl.js",
 "vendor/pmtiles.js"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith('gcgeo-shell-') && k !== SHELL_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('.pmtiles')) return; // handled by offline.js / network

  // The data manifest: network first so updates are noticed, cache when offline.
  if (url.pathname.endsWith('/data/manifest.json')) {
    event.respondWith(
      fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(url.pathname, copy));
        return resp;
      }).catch(() => caches.match(url.pathname, { ignoreSearch: true })),
    );
    return;
  }

  // Everything else in the shell: cache first, then network.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      if (req.mode === 'navigate') {
        return caches.match('./').then((index) => index || fetch(req));
      }
      return fetch(req);
    }),
  );
});
