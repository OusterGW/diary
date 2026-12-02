// Diary Service Worker v2
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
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
