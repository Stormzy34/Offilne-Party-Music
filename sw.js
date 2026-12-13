// Offline Party Music: service worker.
// It only keeps the app itself (pages, styles, scripts, fonts, icons) so the app opens with no internet.
// Songs are not stored here; they live in the app's own database (IndexedDB).
// __BUILD__ is replaced when the zip is made with a fingerprint of the app files, so updates arrive by themselves.
const BUILD = 'd51ce5c966b7';
const CACHE = 'opm-app-' + BUILD;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/views.js', 'js/flows.js', 'js/ui.js', 'js/store.js', 'js/player.js', 'js/pulse.js',
  'js/util.js', 'js/db.js', 'js/tags.js', 'js/likes.js', 'js/online.js', 'js/online-link.js', 'js/volume.js', 'js/views-home.js', 'js/install.js', 'js/assets.js', 'js/stats-core.js', 'js/stats.js', 'js/views-stats.js', 'js/theme.js',
  'fonts/DMSans.woff', 'fonts/texgyreadventor-bold.otf',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-192.png', 'icons/maskable-512.png',
  'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/favicon.ico',
];
const SHELL = new Set(FILES.map((f) => new URL(f, self.location).pathname));
const INDEX = new URL('index.html', self.location).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('opm-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const isPage = req.mode === 'navigate';
  // Everything that is not part of the app itself goes straight to the network.
  if (!isPage && !SHELL.has(url.pathname)) return;
  e.respondWith(
    caches
      .open(CACHE)
      .then((c) => c.match(isPage ? INDEX : url.pathname))
      .then((hit) => hit || fetch(req))
  );
});
