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
