'use client';

import {
  SessionContext,
  SessionProvider,
  useSession,
  type SessionContextValue,
} from 'next-auth/react';
import { startTransition, useEffect, useState, type ReactNode } from 'react';

import { SessionWatch } from './session-watch';

/** Before the first answer, on the server and in the browser alike. */
const UNKNOWN: SessionContextValue = { data: null, status: 'loading', update: async () => null };

/**
 * Exposes `useSession()` to client components.
 *
 * Mounted once in the root layout. `refetchOnWindowFocus` is disabled: it
 * re-fetches the session on every tab focus, which is wasted work for a game
 * session and adds a request to every visibility change.
 *
 * The answer reaches the page as a transition. On a slow phone it comes before the page's own
 * code, and an ordinary update made React take down the page the server had drawn and show its
 * loading screen again. For the same reason the library's provider stands beside the page, not
 * around it, and the other providers of the layout read their data in transitions too.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(UNKNOWN);
  return (
    <>
      <SessionProvider refetchOnWindowFocus={false} refetchWhenOffline={false}>
        <SessionRelay onChange={setSession} />
      </SessionProvider>
      <SessionContext.Provider value={session as never}>
        <SessionWatch />
        {children}
      </SessionContext.Provider>
    </>
  );
}

function SessionRelay({ onChange }: { onChange: (session: SessionContextValue) => void }) {
  const session = useSession();
  useEffect(() => startTransition(() => onChange(session)), [session, onChange]);
  return null;
}
