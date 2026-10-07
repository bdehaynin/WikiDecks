'use client';

/**
 * components/presence-beacon.tsx
 * ---------------------------------------------------------------------------
 * Invisible heartbeat: stamps `lastSeenAt` on mount and every few minutes so
 * friends lists can show online status.
 *
 * Failures are swallowed — presence must never break the page or spam
 * toasts. Signed-out visitors send nothing.
 */

import { useEffect } from 'react';
import { useSession } from 'next-auth/react';

import { sendHeartbeat } from '@/lib/api-client';

const HEARTBEAT_MS = 5 * 60 * 1000;

export function PresenceBeacon() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (status !== 'authenticated' || !userId) return;
    void sendHeartbeat().catch(() => undefined);
    const timer = setInterval(() => {
      void sendHeartbeat().catch(() => undefined);
    }, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [status, userId]);

  return null;
}
