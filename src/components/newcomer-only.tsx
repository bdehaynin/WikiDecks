'use client';

import { useSession } from 'next-auth/react';
import type { ReactNode } from 'react';

import { useKnownPlayer } from '@/lib/known-player';

/**
 * Hides the pitch from players who already have an account. The page itself
 * is cached and the same for everyone, so this is decided in the browser.
 */
export function NewcomerOnly({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const known = useKnownPlayer();
  return status === 'authenticated' || (status === 'loading' && known) ? null : <>{children}</>;
}
