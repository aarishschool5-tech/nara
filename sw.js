/* Nara service worker
 * - Network-first for HTML, JS, CSS, JSON and the manifest: the newest version always wins when online.
 * - Cache-first only for fonts and icons (they never change between versions).
 * - The version comes from the registration URL (sw.js?v=APP_VERSION), so bumping APP_VERSION in app.js
 *   installs a new worker and a fresh cache automatically.
 */
const VERSION = new URL(self.location).searchParams.get('v') || 'dev';
const CACHE = `nara-${VERSION}`;
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './products.js',
  './config.js',
  './learn.js',
  './legal.js',
  './privacy.html',
  './terms.html',
  './support.html',
  './about.html',
  './manifest.webmanifest',
  './fonts/cormorant.woff2',
  './fonts/cormorant-italic.woff2',
  './fonts/inter.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(SHELL.map((url) =>
        fetch(url, { cache: 'no-cache' })
          .then((res) => res.ok && cache.put(url, res))
          .catch(() => {})
      ))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('nara-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

const isStatic = (url) => /\/(fonts|icons)\//.test(url.pathname);

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    // 'no-cache' revalidates with the server so we never get a stale HTTP-cached copy.
    const fresh = await fetch(request, { cache: 'no-cache' });
    if (fresh && fresh.ok) cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Supabase calls go straight to the network, never cached.
  event.respondWith(isStatic(url) ? cacheFirst(request) : networkFirst(request));
});

/* ---------- Push reminders ---------- */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || 'Nara', {
    body: data.body || 'A moment for your skin.',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: data.tag || 'nara-reminder',
    data: { url: data.url || './#/home' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || './#/home', self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        try { await w.navigate(url); } catch {}
        return w.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
