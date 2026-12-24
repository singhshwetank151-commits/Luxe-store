/* Luxe Store Service Worker for Chrome Web Push Notifications */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function sanitizeNotificationUrl(rawUrl) {
  try {
    const base = self.location.origin;
    const resolved = new URL(String(rawUrl || '/'), base);
    if (resolved.origin !== base) return base + '/';
    return resolved.toString();
  } catch {
    return self.location.origin + '/';
  }
}

self.addEventListener('push', (event) => {
  let data = {
    title: 'Luxe Store',
    body: 'New luxury arrivals are now live.',
    url: '/',
    icon: '/hero-collection.png',
    badge: '/favicon.svg',
    tag: 'luxe-store-alert',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = {
          title: String(parsed.title || data.title).slice(0, 80),
          body: String(parsed.body || data.body).slice(0, 200),
          url: String(parsed.url || '/'),
          icon: parsed.icon || data.icon,
          badge: parsed.badge || data.badge,
          image: parsed.image || undefined,
          tag: parsed.tag || data.tag,
        };
      }
    } catch {
      const txt = event.data.text();
      if (txt) data.body = txt.slice(0, 200);
    }
  }

  const options = {
    body: data.body,
    icon: data.icon,
    badge: data.badge,
    tag: data.tag,
    renotify: true,
    data: { url: sanitizeNotificationUrl(data.url) },
  };

  if (data.image) {
    options.image = data.image;
  }

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeNotificationUrl(event.notification?.data?.url || '/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
