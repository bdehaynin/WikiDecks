'use client';

/**
 * components/session-watch.tsx
 * ---------------------------------------------------------------------------
 * The sign-in ended while a page was open: it expired, or the password was
 * reset elsewhere. The page is loaded again, which leads to the sign-in form
 * and back here afterwards, instead of failing on every button.
 *
 * The same goes for a page left open in another tab while somebody else signs
 * in: it kept showing the first player's trades, coins and settings, and its
 * buttons acted for the second one.
 */

import { useSession } from 'next-auth/react';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

import { rememberPlayer } from '@/lib/known-player';
import { SESSION_REFUSED_EVENT } from '@/lib/session-refused-event';

/** Only an answer counts, null for nobody: a failed check says undefined. */
async function signedInPlayer(): Promise<string | null | undefined> {
  try {
    const response = await fetch('/api/auth/session', { cache: 'no-store' });
    if (!response.ok) return undefined;
    const session = (await response.json()) as { user?: { id?: string } } | null;
    return session?.user ? session.user.id : null;
  } catch {
    return undefined;
  }
}

const reloadPage = () => window.location.reload();

export function SessionWatch({ reload = reloadPage }: { reload?: () => void }) {
  const { data, status } = useSession();
  const userId = data?.user?.id;
  const pathname = usePathname();
  const openedBy = useRef<string | null>(null);
  useEffect(() => {
    if (status !== 'loading') rememberPlayer(status === 'authenticated');
  }, [status]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      if ((await signedInPlayer()) === null) reload();
      else checking = false;
    };
    const onRefused = () => void check();
    window.addEventListener(SESSION_REFUSED_EVENT, onRefused);
    return () => window.removeEventListener(SESSION_REFUSED_EVENT, onRefused);
  }, [status, reload]);
  useEffect(() => {
    if (status === 'authenticated' && userId && !openedBy.current) openedBy.current = userId;
    const first = openedBy.current;
    if (!first || status === 'loading' || userId === first) return;
    // This page signs the browser out itself, then says the password changed.
    if (pathname === '/reset-password') return;
    let current = true;
    // A lost connection also looks like nobody, so ask before leaving.
    void signedInPlayer().then((now) => {
      if (current && now !== undefined && now !== first) reload();
    });
    return () => {
      current = false;
    };
  }, [status, userId, pathname, reload]);
  return null;
}
