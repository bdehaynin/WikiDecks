'use client';

import { SessionProvider } from 'next-auth/react';
import type { ReactNode } from 'react';

import { SessionWatch } from './session-watch';

/**
 * Exposes `useSession()` to client components.
 *
 * Mounted once in the root layout. `refetchOnWindowFocus` is disabled: it
 * re-fetches the session on every tab focus, which is wasted work for a game
 * session and adds a request to every visibility change.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <SessionProvider refetchOnWindowFocus={false} refetchWhenOffline={false}>
      <SessionWatch />
      {children}
    </SessionProvider>
  );
}
