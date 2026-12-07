// Diary Service Worker v6 (Push + Offline Cache)
const SHELL_CACHE = 'diary-shell-v6';
const MEDIA_CACHE = 'diary-media-v3';
const MAX_MEDIA_CACHE_ENTRIES = 80;

async function trimMediaCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= MAX_MEDIA_CACHE_ENTRIES) return;
    const excess = keys.length - MAX_MEDIA_CACHE_ENTRIES;
    await Promise.all(keys.slice(0, excess).map(k => cache.delete(k)));
  } catch (e) {}
}
const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon.png',
  './css/themes.css',
  './css/styles.css',
  './js/config.js',
  './js/api.js',
  './js/auth.js',
  './js/lessons.js',
  './js/members.js',
  './js/profile.js',
  './js/bug.js',
  './js/push.js',
  './js/requests.js',
  './js/settings.js',
  './js/onboarding.js',
  './js/tools.js',
  './js/main.js'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(
        APP_SHELL_URLS.map(u => cache.add(new Request(u, { cache: 'reload' })))
      );
      await cache.add(new Request('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2', { mode: 'cors' })).catch(() => {});
    } catch (e) {}
    self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter(k => k !== SHELL_CACHE && k !== MEDIA_CACHE).map(k => caches.delete(k))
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
        const netPromise = fetch(req).then(res => {
          if (res && res.ok) {
            cache.put(req, res.clone()).then(() => trimMediaCache(cache)).catch(() => {});
          }
          return res;
        }).catch(() => null);
        return cached || (await netPromise) || new Response('', { status: 504 });
      })());
    }
    return;
  }

  // CDN-библиотеки (Supabase UMD)
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'unpkg.com') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        return (await cache.match(req, { ignoreSearch: true })) || new Response('', { status: 504 });
      }
    })());
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Версионированные ассеты (?v=...) неизменны по URL — Cache-First для мгновенного старта
  const isVersionedAsset = url.searchParams.has('v') && /\.(?:css|js)$/i.test(url.pathname);
  if (isVersionedAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        return (await cache.match(req, { ignoreSearch: true })) || new Response('', { status: 504 });
      }
    })());
    return;
  }

  // index.html и неверсионированные ресурсы: Network-First с автоматическим fallback в кеш
  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (e) {
      const exact = await cache.match(req);
      if (exact) return exact;
      const noQuery = await cache.match(req, { ignoreSearch: true });
      if (noQuery) return noQuery;
      if (req.mode === 'navigate') {
        const shell = await cache.match('./index.html', { ignoreSearch: true });
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, statusText: 'Offline' });
    }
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
  const targetUrl = payload.url || `./index.html?page=${encodeURIComponent(page)}${day ? `&day=${encodeURIComponent(day)}` : ''}`;

  const options = {
    body,
    icon: './icon.png',
    badge: './icon.png',
    tag: payload.tag || 'diary-hw-request',
    renotify: true,
    data: {
      url: targetUrl,
      page,
      day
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

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  const page = data.page || 'requests';
  const day = data.day || null;
  const relativeUrl = data.url || `./index.html?page=${encodeURIComponent(page)}${day ? `&day=${encodeURIComponent(day)}` : ''}`;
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
            day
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
