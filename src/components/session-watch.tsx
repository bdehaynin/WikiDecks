'use client';

/**
 * components/session-watch.tsx
 * ---------------------------------------------------------------------------
 * The sign-in ended while a page was open: it expired, or the password was
 * reset elsewhere. The page is loaded again, which leads to the sign-in form
 * and back here afterwards, instead of failing on every button.
 */

import { useSession } from 'next-auth/react';
import { useEffect } from 'react';

import { rememberPlayer } from '@/lib/known-player';
import { SESSION_REFUSED_EVENT } from '@/lib/session-refused-event';

/** Only an answer that says "nobody" counts: a failed check proves nothing. */
async function sessionIsOver(): Promise<boolean> {
  try {
    const response = await fetch('/api/auth/session', { cache: 'no-store' });
    if (!response.ok) return false;
    const session = (await response.json()) as { user?: unknown } | null;
    return !session?.user;
  } catch {
    return false;
  }
}

const reloadPage = () => window.location.reload();

export function SessionWatch({ reload = reloadPage }: { reload?: () => void }) {
  const { status } = useSession();
  useEffect(() => {
    if (status !== 'loading') rememberPlayer(status === 'authenticated');
  }, [status]);
  useEffect(() => {
    if (status !== 'authenticated') return;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      if (await sessionIsOver()) reload();
      else checking = false;
    };
    const onRefused = () => void check();
    window.addEventListener(SESSION_REFUSED_EVENT, onRefused);
    return () => window.removeEventListener(SESSION_REFUSED_EVENT, onRefused);
  }, [status, reload]);
  return null;
}
