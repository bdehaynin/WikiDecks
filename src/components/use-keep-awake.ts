'use client';

import { useEffect } from 'react';

/**
 * Keeps a phone's screen on while `moment` is set: people wait, then read, without touching it,
 * and a phone that goes dark misses a question. Gives up after `limitMs` of the same moment, so a
 * page left open does not drain the battery. Browsers without this simply dim as usual.
 */
export function useKeepAwake(moment: string | null, limitMs: number): void {
  useEffect(() => {
    if (!moment || !('wakeLock' in navigator)) return;
    let over = false;
    let asking = false;
    let held: WakeLockSentinel | null = null;
    const ask = () => {
      if (over || asking || (held && !held.released) || document.visibilityState !== 'visible')
        return;
      asking = true;
      navigator.wakeLock
        .request('screen')
        .then((lock) => {
          if (over) void lock.release().catch(() => undefined);
          else held = lock;
        })
        // Refused on low battery, or by Safari before the first tap: the next tap asks again.
        .catch(() => undefined)
        .finally(() => {
          asking = false;
        });
    };
    const stop = () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', ask);
      document.removeEventListener('click', ask);
      void held?.release().catch(() => undefined);
    };
    const timer = setTimeout(stop, limitMs);
    // The browser lets go by itself when the page is hidden.
    document.addEventListener('visibilitychange', ask);
    document.addEventListener('click', ask);
    ask();
    return stop;
  }, [moment, limitMs]);
}
