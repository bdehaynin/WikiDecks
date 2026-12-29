'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { BoosterState } from '@/lib/api-client';
import { lastAnswer } from '@/lib/last-answer';
import { nextPackShelf, type PackShelf } from '@/lib/pack-unlock';

/** Which player this browser last showed the Standard Booster alone. */
const LOCKED_KEY = 'wikidecks:packs-locked';

function wasLocked(userId: string | undefined): boolean {
  try {
    const player = window.localStorage.getItem(LOCKED_KEY);
    // The stock can be read before the page knows who is signed in.
    return player !== null && (userId === undefined || player === userId);
  } catch {
    return false;
  }
}

/**
 * Which packs the pack page shows, from what the Standard panel reads with its
 * stock. Until the first answer only the Standard Booster shows: the other
 * packs may appear, never disappear.
 */
export function usePackShelf(userId: string | undefined) {
  const [shelf, setShelf] = useState<PackShelf>(() => {
    const left = lastAnswer<BoosterState>('boosters', userId)?.packsToUnlock;
    return left === undefined
      ? { kind: 'checking' }
      : nextPackShelf({ kind: 'checking' }, left, false);
  });
  // Never changes: the panel reads its stock again when it does.
  const player = useRef(userId);
  player.current = userId;
  const onPacksToUnlock = useCallback((left: number | null) => {
    const before = wasLocked(player.current);
    setShelf((now) => nextPackShelf(now, left, before));
  }, []);
  useEffect(() => {
    if (!userId) return;
    try {
      if (shelf.kind === 'locked') window.localStorage.setItem(LOCKED_KEY, userId);
    } catch {
      // Only the moment after a reload is lost.
    }
  }, [shelf.kind, userId]);
  /** The new packs have been shown: do not announce them again. */
  const announced = useCallback(() => {
    try {
      window.localStorage.removeItem(LOCKED_KEY);
    } catch {
      // Announced once more on the next visit, at worst.
    }
  }, []);
  return { shelf, onPacksToUnlock, announced };
}
