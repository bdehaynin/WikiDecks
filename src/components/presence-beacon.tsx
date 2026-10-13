'use client';

/**
 * components/presence-beacon.tsx
 * ---------------------------------------------------------------------------
 * Invisible heartbeat: stamps `lastSeenAt` on mount and every few minutes so
 * friends lists can show online status.
 *
 * Failures are swallowed - presence must never break the page or spam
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
    let inFlight = false;
    let lastSentAt = 0;
    const heartbeat = async () => {
      if (document.hidden || navigator.onLine === false || inFlight) return;
      if (Date.now() - lastSentAt < HEARTBEAT_MS) return;
      inFlight = true;
      try {
        await sendHeartbeat();
        lastSentAt = Date.now();
      } catch {
        // Presence remains best effort; the next tick can retry.
      } finally {
        inFlight = false;
      }
    };
    void heartbeat();
    const resume = () => void heartbeat();
    const timer = setInterval(resume, HEARTBEAT_MS);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [status, userId]);

  return null;
}
