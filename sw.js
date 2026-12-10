// Diary Service Worker v8 (ES Modules Shell + Web Push + Offline Media Cache)
const SHELL_CACHE = 'diary-shell-v8';
const MEDIA_CACHE = 'diary-media-v3';
const MAX_MEDIA_CACHE_ENTRIES = 80;

const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon.png',
  './src/styles/tokens.css',
  './src/styles/base.css',
  './src/styles/components.css',
  './src/app.js',
  './src/config.js',
  './src/state/store.js',
  './src/services/supabase.js',
  './src/services/auth.js',
  './src/services/diary.js',
  './src/services/requests.js',
  './src/services/members.js',
  './src/services/push.js',
  './src/components/icons.js',
  './src/components/toast.js',
  './src/components/sheet.js',
  './src/components/lightbox.js',
  './src/views/authView.js',
  './src/views/diaryView.js',
  './src/views/overviewView.js',
  './src/views/profileView.js'
];

async function trimMediaCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= MAX_MEDIA_CACHE_ENTRIES) return;
    const excess = keys.length - MAX_MEDIA_CACHE_ENTRIES;
    await Promise.all(keys.slice(0, excess).map(k => cache.delete(k)));
  } catch (e) {}
}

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

  event.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    try {
      const res = await fetch(req);
      if (res && res.ok) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    } catch (e) {
      const cached = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
      if (cached) return cached;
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
    data: { url: targetUrl, page, day }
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
          client.postMessage({ type: 'DIARY_NAVIGATE', page, day });
          return;
        }
      } catch (e) {}
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(fullUrl);
    }
  })());
});
