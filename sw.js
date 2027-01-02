// Diary Service Worker v12 (React/Vite Assets + Push + Network-First HTML / SWR Shell Cache)
const SHELL_CACHE = 'diary-shell-v12';
const ASSETS_CACHE = 'diary-assets-v1';
const MEDIA_CACHE = 'diary-media-v3';
const MAX_ASSET_CACHE_ENTRIES = 60;
const MAX_MEDIA_CACHE_ENTRIES = 80;

async function trimCache(cache, maxEntries) {
  try {
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    await Promise.all(keys.slice(0, excess).map(k => cache.delete(k)));
  } catch (e) {}
}

const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(
        APP_SHELL_URLS.map(u => cache.add(new Request(u, { cache: 'reload' })))
      );
    } catch (e) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter(k => k !== SHELL_CACHE && k !== ASSETS_CACHE && k !== MEDIA_CACHE).map(k => caches.delete(k))
      );
    } catch (e) {}
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Не перехватываем динамические API-запросы Supabase Auth / REST / Edge Functions
  if (url.hostname.endsWith('.supabase.co')) {
    if (url.pathname.includes('/storage/v1/object/public/')) {
      event.respondWith((async () => {
        const cache = await caches.open(MEDIA_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && res.ok) {
            cache.put(req, res.clone()).then(() => trimCache(cache, MAX_MEDIA_CACHE_ENTRIES)).catch(() => {});
          }
          return res;
        } catch (e) {
          return new Response('', { status: 504 });
        }
      })());
    }
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Хэшированные ассеты сборки Vite (/assets/...) неизменны — Cache-First с ограничением размера
  if (url.pathname.includes('/assets/') && /\.(?:js|css|woff2?|svg|png)$/i.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone()).then(() => trimCache(cache, MAX_ASSET_CACHE_ENTRIES)).catch(() => {});
        }
        return res;
      } catch (e) {
        return new Response('', { status: 504 });
      }
    })());
    return;
  }

  // index.html (навигация): Network-First с таймаутом 2.5с и откатом в кэш, чтобы свежие деплои приходили сразу
  // Остальные shell-ресурсы (manifest, icon): Stale-While-Revalidate
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const isNav = req.mode === 'navigate';
    let cached = null;
    if (isNav) {
      cached =
        (await cache.match('./index.html', { ignoreSearch: true })) ||
        (await cache.match(req)) ||
        (await cache.match(req, { ignoreSearch: true }));
    } else {
      cached =
        (await cache.match(req)) ||
        (await cache.match(req, { ignoreSearch: true }));
    }

    const networkPromise = fetch(new Request(req, { cache: 'no-cache' }))
      .then(res => {
        if (res && res.ok) {
          const cacheKey = isNav ? './index.html' : req;
          cache.put(cacheKey, res.clone()).catch(() => {});
        }
        return res;
      })
      .catch(() => null);

    if (isNav) {
      const timeoutPromise = cached
        ? new Promise(resolve => setTimeout(() => resolve(null), 2500))
        : networkPromise;
      const fastNet = await Promise.race([networkPromise, timeoutPromise]);
      if (fastNet && fastNet.ok) return fastNet;
      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }
      const res = await networkPromise;
      if (res) return res;
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }

    if (cached) {
      event.waitUntil(networkPromise);
      return cached;
    }

    const res = await networkPromise;
    if (res) return res;

    return new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});

self.addEventListener('push', event => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (e) {
      payload = { title: 'Diary', body: event.data.text() };
    }
  }

  const title = payload.title || 'Diary';
  const body = payload.body || 'Новое уведомление';
  const page = payload.page || 'requests';
  const day = payload.day || null;
  const bugId = payload.bugId || null;
  const targetUrl =
    payload.url ||
    `./index.html?page=${encodeURIComponent(page)}${day ? `&day=${encodeURIComponent(day)}` : ''}${bugId ? `&bug=${encodeURIComponent(bugId)}` : ''}`;

  const options = {
    body,
    icon: './icon.png',
    badge: './icon.png',
    tag: payload.tag || 'diary-hw-request',
    renotify: true,
    data: {
      url: targetUrl,
      page,
      day,
      bugId
    }
  };

  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    if (typeof payload.badgeCount === 'number' && self.registration?.setAppBadge) {
      try {
        if (payload.badgeCount > 0) await self.registration.setAppBadge(payload.badgeCount);
        else await self.registration.clearAppBadge?.();
      } catch (e) {}
    }
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'DIARY_CLEAR_MEDIA_CACHE') {
    event.waitUntil(caches.delete(MEDIA_CACHE).catch(() => {}));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  const page = data.page || 'requests';
  const day = data.day || null;
  const bugId = data.bugId || null;
  const relativeUrl =
    data.url ||
    `./index.html?page=${encodeURIComponent(page)}${day ? `&day=${encodeURIComponent(day)}` : ''}${bugId ? `&bug=${encodeURIComponent(bugId)}` : ''}`;
  const fullUrl = new URL(relativeUrl, self.location.href).href;
  const scopePrefix = new URL('./', self.location.href).href;

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      try {
        if (client.url.startsWith(scopePrefix)) {
          await client.focus();
          client.postMessage({
            type: 'DIARY_NAVIGATE',
            page,
            day,
            bugId
          });
          return;
        }
      } catch (e) {}
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(fullUrl);
    }
  })());
});
