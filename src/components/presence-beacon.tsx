'use client';

/**
 * components/presence-beacon.tsx
 * ---------------------------------------------------------------------------
 * Invisible heartbeat: stamps `lastSeenAt` on mount and every few minutes so
 * friends lists can show online status, and keeps the player's time zone so
 * reminders reach them in their own evening.
 *
 * Failures are swallowed - presence must never break the page or spam
 * toasts. Signed-out visitors send nothing.
 */

import { useEffect } from 'react';
import { useSession } from 'next-auth/react';

import { sendHeartbeat } from '@/lib/api-client';
import { PLAYER_BACK_EVENT, playerIsAway, watchPlayer } from '@/lib/player-away';

const HEARTBEAT_MS = 5 * 60 * 1000;

/** "Asia/Tokyo", or nothing when the browser does not say. */
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

export function PresenceBeacon() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (status !== 'authenticated' || !userId) return;
    watchPlayer();
    let inFlight = false;
    let lastSentAt = 0;
    const heartbeat = async () => {
      if (document.hidden || navigator.onLine === false || inFlight) return;
      // A page left open on a desk is not a player online.
      if (playerIsAway()) return;
      if (Date.now() - lastSentAt < HEARTBEAT_MS) return;
      inFlight = true;
      try {
        await sendHeartbeat(browserTimeZone());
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
    window.addEventListener(PLAYER_BACK_EVENT, resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener(PLAYER_BACK_EVENT, resume);
    };
  }, [status, userId]);

  return null;
}
