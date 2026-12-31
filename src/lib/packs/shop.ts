/**
 * lib/packs/shop.ts
 * ---------------------------------------------------------------------------
 * What the Packs page sells on a given day, the same for every player. The
 * page is prepared ahead of time with it; the browser works it out again when
 * the page was prepared on an earlier day (see `PackShowcase`).
 */

import { getMonthlyEditions, type MonthlyEdition } from './monthly';
import { rotatingPacksOnSale } from './rotation';
import { CORE_THEMED_PACKS, CORE_THEMED_PACKS_ON_SALE, type ThemedPack } from './themed';

export interface PackShop {
  /** The UTC day this shop is for (`2026-12-31`). Packs only change at midnight UTC. */
  day: string;
  themes: readonly ThemedPack[];
  monthlyEditions: readonly MonthlyEdition[];
}

export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

export function packShop(now: Date): PackShop {
  return {
    day: utcDay(now),
    themes: CORE_THEMED_PACKS_ON_SALE ? CORE_THEMED_PACKS : rotatingPacksOnSale(now),
    monthlyEditions: getMonthlyEditions(now),
  };
}
