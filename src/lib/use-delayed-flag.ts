/**
 * lib/use-delayed-flag.ts
 * ---------------------------------------------------------------------------
 * True once `active` has stayed true for at least `delayMs`, false again the
 * instant `active` goes false. Lets a caller show a different message only
 * once a wait has run long enough to need explaining - a fast, cache-hit
 * pack opening never flashes a "this is taking a while" state, but one that
 * is minting a brand-new card from Wikipedia gets one after a beat.
 */

'use client';

import { useEffect, useState } from 'react';

export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => clearTimeout(timer);
  }, [active, delayMs]);
  return elapsed;
}
