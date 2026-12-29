'use client';

/**
 * components/visit-beacon.tsx
 * ---------------------------------------------------------------------------
 * Counts a visit by someone without an account, once per arrival. Players who
 * are signed in, or were last time on this browser, are not counted.
 */

import { useEffect, useRef } from 'react';
import { useSession } from 'next-auth/react';

import { isKnownPlayer } from '@/lib/known-player';
import { countArrival, currentSource, tidyAddress } from '@/lib/visit-memory';

export function VisitBeacon() {
  const { status } = useSession();
  // `SessionWatch` forgets a signed-out player as soon as the session is read.
  const known = useRef(false);
  const counted = useRef(false);

  useEffect(() => {
    known.current = isKnownPlayer();
    currentSource();
    tidyAddress();
  }, []);

  useEffect(() => {
    if (status !== 'unauthenticated' || counted.current) return;
    counted.current = true;
    if (!known.current) countArrival();
  }, [status]);

  return null;
}
