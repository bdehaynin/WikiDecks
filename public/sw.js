/**
 * public/sw.js
 * ---------------------------------------------------------------------------
 * Minimal service worker: installability without caching surprises.
 *
 * Chrome only fires `beforeinstallprompt` for sites with a manifest, icons
 * and a service worker with a `fetch` handler — this file is that third
 * requirement. It deliberately caches *nothing*: a stale app shell served
 * from cache is worse than no offline support, and the game is online-only
 * by design (every action hits the API). The fetch handler passes every
 * request straight through to the network.
 */

/* global self */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});

self.addEventListener('push', (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    return;
  }
  if (!message || typeof message.title !== 'string') return;
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: '/icons/icon-192.png?v=2',
      data: {
        url:
          typeof message.url === 'string' &&
          message.url.startsWith('/') &&
          !message.url.startsWith('//')
            ? message.url
            : '/battle',
      },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url ?? '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const existing = windows.find(
        (client) => new URL(client.url).origin === self.location.origin,
      );
      if (existing) {
        await existing.navigate(target.href);
        return existing.focus();
      }
      return self.clients.openWindow(target.href);
    }),
  );
});
