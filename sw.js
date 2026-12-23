// Offline Party Music: service worker.
// It only keeps the app itself (pages, styles, scripts, fonts, icons) so the app opens with no internet.
// Songs are not stored here; they live in the app's own database (IndexedDB).
// __BUILD__ is replaced when the zip is made with a fingerprint of the app files, so updates arrive by themselves.
const BUILD = '61b009df5b57';
const CACHE = 'opm-app-' + BUILD;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/views.js', 'js/flows.js', 'js/ui.js', 'js/store.js', 'js/player.js', 'js/pulse.js',
  'js/util.js', 'js/db.js', 'js/tags.js', 'js/likes.js', 'js/online.js', 'js/online-link.js', 'js/volume.js', 'js/views-home.js', 'js/install.js', 'js/assets.js', 'js/stats-core.js', 'js/stats.js', 'js/views-stats.js', 'js/theme.js', 'js/layout.js', 'js/deck.js', 'js/select.js', 'js/reorder.js',
  'fonts/DMSans.woff', 'fonts/texgyreadventor-bold.otf',
  'fonts/OPMDigits-400.woff', 'fonts/OPMDigits-500.woff', 'fonts/OPMDigits-600.woff', 'fonts/OPMDigits-700.woff',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-192.png', 'icons/maskable-512.png',
  'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/favicon.ico',
];
const SHELL = new Set(FILES.map((f) => new URL(f, self.location).pathname));
const INDEX = new URL('index.html', self.location).pathname;
const MANIFEST = new URL('manifest.webmanifest', self.location).pathname;
// The phone colors its own bottom bar (and the start screen) with the two colors of the manifest, and a page cannot change a manifest while it runs.
// So js/theme.js leaves the color of the chosen theme in the 'opm-theme' cache, and it is written into the manifest here, on its way out.
const BAR_BOX = 'opm-theme';
const BAR_KEY = new URL('bar-color', self.location).href;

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

// The manifest of the app with the colors of the chosen theme. Anything unexpected (no color left yet, a broken file): the manifest as it is.
async function themedManifest(req) {
  const plain = (await caches.open(CACHE).then((c) => c.match(MANIFEST))) || (await fetch(req));
  try {
    const box = await caches.open(BAR_BOX).then((c) => c.match(BAR_KEY));
    const color = box ? (await box.text()).trim() : '';
    if (!/^#[0-9a-f]{6}$/.test(color)) return plain;
    const manifest = await plain.clone().json();
    manifest.theme_color = manifest.background_color = color;
    return new Response(JSON.stringify(manifest), { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' } });
  } catch {
    return plain;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === MANIFEST) {
    e.respondWith(themedManifest(req));
    return;
  }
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
