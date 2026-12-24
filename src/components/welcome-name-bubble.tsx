'use client';

/**
 * components/welcome-name-bubble.tsx
 * ---------------------------------------------------------------------------
 * Greets a player who joined with Google by the neutral name they were given
 * and links to the username field in Settings. It goes away once they rename
 * or close it (remembered on this device).
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { UserRound, X } from 'lucide-react';

import { isNeutralUsername } from '@/lib/neutral-username';

const closedKey = (userId: string) => `wikidecks:welcome-name-closed:${userId}`;

export function WelcomeNameBubble() {
  const { data } = useSession();
  const pathname = usePathname();
  const userId = data?.user?.id;
  const username = data?.user?.username ?? '';
  const [closed, setClosed] = useState(true);

  useEffect(() => {
    if (!userId) return;
    try {
      setClosed(window.localStorage.getItem(closedKey(userId)) !== null);
    } catch {
      setClosed(false);
    }
  }, [userId]);

  if (closed || !userId || !isNeutralUsername(username)) return null;
  // Not over a battle, and not above the very field it points to.
  if (pathname.startsWith('/settings') || pathname.startsWith('/battle/')) return null;

  function close() {
    setClosed(true);
    try {
      window.localStorage.setItem(closedKey(userId!), '1');
    } catch {
      // Private mode: it stays closed until the next visit.
    }
  }

  return (
    <aside
      aria-label="Welcome"
      className="mb-3 flex items-center gap-3 rounded-2xl border border-blue-200 bg-surface px-4 py-2.5 shadow-sm dark:border-blue-400/30 [body:has([data-pack-reveal])_&]:hidden"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
        <UserRound className="h-4 w-4" aria-hidden />
      </span>
      <p className="min-w-0 flex-1 text-xs text-ink-secondary">
        <span className="block text-sm font-bold text-ink">
          Welcome, <span translate="no">{username}</span>!
        </span>
        To change your username, visit the{' '}
        <Link
          prefetch={false}
          href="/settings#account-username"
          className="tap-area relative font-semibold text-ink-accent underline"
        >
          settings page
        </Link>
        .
      </p>
      <button
        type="button"
        onClick={close}
        aria-label="Close"
        className="tap-area relative shrink-0 rounded-lg p-1.5 text-ink-muted transition-colors hover:text-ink"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </aside>
  );
}
