const SHELL_CACHE = 'nur-al-quran-pwa-v5';
const PREVIOUS_SHELL_CACHES = ['nur-al-quran-pwa-v2', 'nur-al-quran-pwa-v3', 'nur-al-quran-pwa-v4'];
const VERSIONED_SHELL = ['./styles.css?v=5', './app.js?v=5'];
const API_CACHE = 'nur-al-quran-api-v1';
const LEGACY_CACHE = 'nur-al-quran-pwa-v1';
const QURAN_API_ORIGIN = 'https://api.alquran.cloud';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  ...VERSIONED_SHELL,
  './fonts/AmiriQuran-1.003.ttf',
  './fonts/Amiri-Regular-1.003.ttf',
  './fonts/OFL-Amiri.txt',
  './app.js',
  './manifest.webmanifest',
  './privacy.html',
  './delete-account.html',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    // Ignore older HTTP-cache entries before replacing the working v2 shell.
    await shell.addAll(APP_SHELL.map((path) => new Request(path, { cache: 'reload' })));
    // Pages may publish the worker before all shell entries are fresh at a given edge.
    for (const path of ['./', './index.html']) {
      const markup = await (await shell.match(path))?.text();
      if (!VERSIONED_SHELL.every((asset) => markup?.includes(asset))) {
        throw new Error('Nur Al-Quran: waiting for the matching app shell');
      }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    if (await caches.has(LEGACY_CACHE)) {
      try {
        const legacy = await caches.open(LEGACY_CACHE);
        const api = await caches.open(API_CACHE);
        for (const request of await legacy.keys()) {
          if (new URL(request.url).origin !== QURAN_API_ORIGIN) continue;
          if (await api.match(request)) continue;
          const oldResponse = await legacy.match(request);
          if (oldResponse) await api.put(request, oldResponse);
        }
        // Do not remove the old cache until the offline readings are safely copied.
        await caches.delete(LEGACY_CACHE);
      } catch (error) {
        // If a device is out of storage or blocks a copy, keep the old offline fallback.
        console.warn('Nur Al-Quran: offline cache migration deferred', error);
      }
    }
    // v2/v3 kept reading data in API_CACHE (or LEGACY_CACHE if migration was deferred).
    await Promise.all(PREVIOUS_SHELL_CACHES.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cache-first for the shell, with a background refresh in this cache only.
  if (url.origin === self.location.origin) {
    const network = fetch(request, { cache: 'no-cache' }).then(async (response) => {
      if (response.ok) {
        try {
          const shell = await caches.open(SHELL_CACHE);
          await shell.put(request, response.clone());
        } catch (error) {
          console.warn('Nur Al-Quran: shell refresh not cached', error);
        }
      }
      return response;
    }).catch(() => undefined);
    event.waitUntil(network);
    event.respondWith((async () => {
      const shell = await caches.open(SHELL_CACHE);
      return (await shell.match(request)) || (await network) || Response.error();
    })());
    return;
  }

  // Network-first for readings; versioning the shell does not clear these responses.
  if (url.origin === QURAN_API_ORIGIN) {
    event.respondWith((async () => {
      const api = await caches.open(API_CACHE);
      let response;
      try {
        response = await fetch(request);
      } catch {
        // Use the saved reading below when the network is unavailable.
      }
      if (response?.ok) {
        try {
          await api.put(request, response.clone());
        } catch (error) {
          console.warn('Nur Al-Quran: reading not cached', error);
        }
        return response;
      }
      const cached = await api.match(request);
      if (cached) return cached;
      if (await caches.has(LEGACY_CACHE)) {
        const legacy = await caches.open(LEGACY_CACHE);
        const oldResponse = await legacy.match(request);
        if (oldResponse) return oldResponse;
      }
      return response || Response.error();
    })());
  }
});
