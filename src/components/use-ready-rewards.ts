'use client';

/**
 * components/use-ready-rewards.ts
 * ---------------------------------------------------------------------------
 * How many rewards wait on the Achievements page (achievements plus weekly
 * quests), for the badge in the menu. Re-read when the player moves to
 * another page, at most once a minute, and at once after a claim (the page
 * fires `REWARDS_CHANGED_EVENT`). A failed read keeps the last count.
 */

import { useEffect, useRef, useState } from 'react';

import { getAchievementSummary } from '@/lib/api-client';
import { REWARDS_CHANGED_EVENT } from '@/lib/rewards-events';

const REFRESH_MS = 60_000;

export function useReadyRewards(pathname: string, enabled: boolean): number {
  const [ready, setReady] = useState(0);
  const lastRead = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const read = () => {
      lastRead.current = Date.now();
      getAchievementSummary()
        .then((summary) => setReady(summary.ready))
        .catch(() => undefined);
    };
    window.addEventListener(REWARDS_CHANGED_EVENT, read);
    return () => window.removeEventListener(REWARDS_CHANGED_EVENT, read);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || Date.now() - lastRead.current < REFRESH_MS) return;
    lastRead.current = Date.now();
    getAchievementSummary()
      .then((summary) => setReady(summary.ready))
      .catch(() => undefined);
  }, [pathname, enabled]);

  return enabled ? ready : 0;
}
