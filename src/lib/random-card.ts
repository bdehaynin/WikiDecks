/**
 * lib/random-card.ts
 * ---------------------------------------------------------------------------
 * "Surprise me" in the Catalog: which rarity the random card comes from.
 * Six cards in ten in the catalog are Common, so an even draw would nearly
 * always show an article nobody knows. Most surprises are well-read articles,
 * with some of everything.
 */

import type { RarityTier } from '@/lib/scoring';

export const SURPRISE_WEIGHTS: Record<RarityTier, number> = {
  LEGENDARY: 10,
  ULTRA_RARE: 20,
  SUPER_RARE: 30,
  RARE: 20,
  PC: 10,
  COMMON: 10,
};

/** The rarity `roll` (0 up to, not including, 1) lands on. */
export function surpriseRarity(roll: number): RarityTier {
  const entries = Object.entries(SURPRISE_WEIGHTS) as Array<[RarityTier, number]>;
  let left = roll * entries.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [rarity, weight] of entries) {
    left -= weight;
    if (left < 0) return rarity;
  }
  return 'COMMON';
}
