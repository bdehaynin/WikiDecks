'use client';

import { useSession } from 'next-auth/react';
import type { ReactNode } from 'react';

/**
 * Hides the pitch from players who already have an account. The page itself
 * is cached and the same for everyone, so this is decided in the browser.
 */
export function NewcomerOnly({ children }: { children: ReactNode }) {
  const { status } = useSession();
  return status === 'authenticated' ? null : <>{children}</>;
}
