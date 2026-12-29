'use client';

import { useEffect, useState } from 'react';

/**
 * lib/known-player.ts
 * ---------------------------------------------------------------------------
 * Whether someone is signed in on this browser, as last seen. The shared card
 * page is cached and made for newcomers; on a slow connection this keeps it
 * from showing a player the pitch until their session is read.
 */

const KEY = 'wikidecks:player';

export function rememberPlayer(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is off: the page waits for the session, as before.
  }
}

export function isKnownPlayer(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    // Same as never seen.
    return false;
  }
}

/** False in the first render, like the server's, then what was remembered. */
export function useKnownPlayer(): boolean {
  const [known, setKnown] = useState(false);
  useEffect(() => setKnown(isKnownPlayer()), []);
  return known;
}
