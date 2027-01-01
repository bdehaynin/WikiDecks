'use client';

import type { MouseEvent, ReactNode } from 'react';

import { authLandingUrl } from '@/lib/auth-entry';

/**
 * Picks the form of the landing page (`LandingAuthPanel` follows the address) and goes to it. The
 * page and its carousel stay: as an ordinary link it would ask the server for the page again.
 */
export function LandingAuthLink({
  mode,
  callbackUrl,
  className,
  children,
}: {
  mode: 'login' | 'register';
  callbackUrl?: string;
  className?: string;
  children: ReactNode;
}) {
  const href = authLandingUrl(mode, callbackUrl);
  function pick(event: MouseEvent) {
    const form = document.getElementById('account');
    if (!form || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, '', href);
    form.scrollIntoView();
  }
  return (
    <a href={href} onClick={pick} className={className}>
      {children}
    </a>
  );
}
