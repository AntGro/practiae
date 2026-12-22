// Service worker for Practiae (PWA), modelled on DeLaClaw's: the whole
// app shell is precached under a versioned cache, so the installed app
// opens offline and updates atomically when the version moves.
// CACHE_VERSION derives from the app version in VERSION (repo root):
// it is 'practiae-<APP_VERSION>', and the app version bumps on every
// commit — so the cache moves with every release and a stale shell is
// never served. tests/tests.js pins VERSION, js/version.js and this
// file together, and checks that every shell file is precached.
const CACHE_VERSION = 'practiae-1.2.15';

const PRECACHE_URLS = [
  './',
  'index.html',
  'app.html',
  'demo.html',
  'style.css',
  'logo.svg',
  'logo-maskable.svg',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
  'icons/brand/googledrive.svg',
  'data/default_routine.json',
  'js/app.js',
  'js/chart.js',
  'js/config.js',
  'js/demo.js',
  'js/generate.js',
  'js/icons.js',
  'js/optimize.js',
  'js/parts.js',
  'js/prefs.js',
  'js/session.js',
  'js/store.js',
  'js/sw-register.js',
  'js/utils.js',
  'js/version.js',
  'js/welcome.js',
  'js/adapters/drive.js',
  'js/adapters/local.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => Promise.all(PRECACHE_URLS.map(async (url) => {
        // cache:'reload', never addAll: Cloudflare's zone Browser Cache
        // TTL rewrites _headers to max-age=14400 on .js files, so the
        // HTTP cache can hold the previous build for four hours. A new
        // worker that precaches from it installs a fresh cache name
        // around stale code, and reopening the app changes nothing —
        // measured 21 Dec 2026, when the replaced hero examples
        // survived two releases on an iPhone.
        const res = await fetch(url, { cache: 'reload' });
        if (!res.ok) throw new Error(`precache ${url}: ${res.status}`);
        await cache.put(url, res);
      })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// A response that arrived via a redirect (Cloudflare Pages answers
// /index.html with a 308 to /, /app.html with a 308 to /app) carries
// the `redirected` flag, and Chrome refuses it as the answer to a
// navigation request — the page fails with ERR_FAILED. Rebuild the
// response without the flag before handing it to a navigation; the
// body, status and headers are unchanged.
function forNavigation(res) {
  if (!res || !res.redirected) return res;
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

// Same-origin GETs only: cache-first (the shell is versioned), falling
// back to the network and caching the fresh copy. Google endpoints
// (Drive API, OAuth) are cross-origin and are never intercepted — the
// sign-in redirect and every Drive request go straight to the network.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const navigate = event.request.mode === 'navigate';
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true })
      .then((hit) => hit || fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, copy));
        return res;
      }))
      .then((res) => (navigate ? forNavigation(res) : res))
      .catch(async () => {
        if (navigate) return forNavigation(await caches.match('app.html', { ignoreSearch: true }));
        throw new Error('offline and not cached: ' + url.pathname);
      })
  );
});
