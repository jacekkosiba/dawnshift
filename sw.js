// Service worker: aplikacja działa bez internetu. Strategia „najpierw sieć”, więc nowa wersja
// jest widoczna od razu, a kopia z pamięci służy tylko, gdy sieci brak.
// Obsługuje tylko pliki własnej aplikacji: pomija test/ i podglądy gałęzi (preview/).
const SCOPE = new URL(self.registration.scope);
const CACHE = `dawnshift:${SCOPE.pathname}`;
const ASSETS = ['./', 'index.html', 'app.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/app.js', 'js/chart.js', 'js/engines.js', 'js/i18n.js', 'js/score.js', 'js/schedule.js', 'js/sounds.js', 'js/store.js', 'js/wav.js', 'js/icons.js',
  'fonts/jersey-10-latin-400-normal.woff2', 'fonts/jersey-10-latin-ext-400-normal.woff2', 'fonts/pixelify-sans-latin-400-normal.woff2', 'fonts/pixelify-sans-latin-700-normal.woff2', 'fonts/pixelify-sans-latin-ext-400-normal.woff2', 'fonts/pixelify-sans-latin-ext-700-normal.woff2', 'fonts/vt323-latin-400-normal.woff2', 'fonts/vt323-latin-ext-400-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Sieć z pominięciem cache HTTP (GitHub Pages: max-age=600) i limitem 3 s; potem kopia z pamięci.
function fromNetwork(req) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3000);
  return fetch(req, { cache: 'no-cache', signal: ctrl.signal }).then((res) => {
    clearTimeout(timer);
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  });
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== SCOPE.origin) return;
  const rel = url.pathname.slice(SCOPE.pathname.length);
  if (!url.pathname.startsWith(SCOPE.pathname) || rel.startsWith('test/') || rel.startsWith('preview/')) return;
  e.respondWith(fromNetwork(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
