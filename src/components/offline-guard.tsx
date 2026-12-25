'use client';

/**
 * components/offline-guard.tsx
 * ---------------------------------------------------------------------------
 * Without a connection, following a link replaces the page with the browser's
 * blank error page, which looks like a crash in the installed app. The link is
 * held back and the player is told why; the page they were on stays.
 */

import { useEffect } from 'react';

import { OFFLINE_ACTION_EVENT } from '@/lib/offline-action';

import { useToast } from './toast-provider';

export function OfflineGuard() {
  const { notify } = useToast();
  useEffect(() => {
    const explain = () => notify('You are offline. Check your connection and try again.', 'error');
    const onClick = (event: MouseEvent) => {
      if (navigator.onLine) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      // In-page anchors and mail links work without a connection.
      if (!link || !/^(\/|https?:)/.test(link.getAttribute('href') ?? '')) return;
      event.preventDefault();
      event.stopPropagation();
      explain();
    };
    // Before React's own handlers, so Next.js does not start the navigation.
    window.addEventListener('click', onClick, true);
    window.addEventListener(OFFLINE_ACTION_EVENT, explain);
    return () => {
      window.removeEventListener('click', onClick, true);
      window.removeEventListener(OFFLINE_ACTION_EVENT, explain);
    };
  }, [notify]);
  return null;
}
