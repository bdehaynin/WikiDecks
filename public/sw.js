/**
 * public/sw.js
 * ---------------------------------------------------------------------------
 * Notification service worker without caching or request interception.
 *
 * The game is online-only: let the browser perform requests and handle
 * navigation cancellation directly. A pass-through fetch handler adds a
 * network proxy without providing an offline response. Current Chrome
 * install criteria do not require it; the worker remains for web push.
 * https://web.dev/articles/install-criteria
 * https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/fetch_event
 */

/* global self */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    return;
  }
  if (!message || typeof message.title !== 'string') return;
  // A mark on the installed app's icon; the bell puts the exact number there once it opens.
  if (self.navigator.setAppBadge) event.waitUntil(self.navigator.setAppBadge().catch(() => {}));
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      // News with the tag of an older notice still on screen takes its place. Without
      // this it does so in silence, and a friend's second message goes unnoticed.
      renotify: Boolean(message.tag),
      icon: '/icons/icon-192.png?v=2',
      // Android's status bar keeps only the shape of this one.
      badge: '/icons/badge-96.png',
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
        try {
          await existing.navigate(target.href);
          return await existing.focus();
        } catch {
          // A tab this worker does not control (after a forced reload, say)
          // refuses to be moved: the page opens in a window of its own below.
        }
      }
      return self.clients.openWindow(target.href);
    }),
  );
});
