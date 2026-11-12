'use client';

/**
 * components/service-worker-register.tsx
 * ---------------------------------------------------------------------------
 * Registers the notification service worker once (`public/sw.js`).
 *
 * Renders nothing. Registration is guarded (unsupported browsers,
 * non-secure contexts and failures all no-op) and runs a single time per
 * page load - the worker itself caches nothing, so re-registration is
 * always safe.
 */

import { useEffect } from 'react';

export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Notification support must never prevent the online game from loading.
    });
  }, []);
  return null;
}
