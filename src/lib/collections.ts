/**
 * lib/collections.ts
 * ---------------------------------------------------------------------------
 * Category-set completion and reward math.
 *
 * Pure module — no I/O. A set is complete when the player owns every card
 * whose `primaryCategory` matches; the coin reward scales with set size and
 * peaks with the set's rarest tier, so finishing a Legendary shelf pays
 * like one. The claim route enforces all of this transactionally; this file
 * computes the numbers both sides agree on.
 */

import { rarityRank, type RarityTier } from './scoring';

/**
 * Reward multiplier keyed off the rarest tier present in the set.
 * Completing a Legendary shelf pays 5x a Common shelf of equal size.
 */
export const RARITY_REWARD_MULTIPLIER: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 1.25,
  RARE: 1.5,
  SUPER_RARE: 2,
  ULTRA_RARE: 3,
  LEGENDARY: 5,
  LEGENDARY_PLUS: 8,
};

/**
 * Coin reward for completing a set.
 *
 *   Reward = totalCards × 100 × multiplier(rarest tier in set)
 *
 * Rounded to whole coins. A minimum of 100 coins keeps degenerate
 * single-card sets worth claiming.
 */
export function setReward(totalCards: number, rarestTier: RarityTier): number {
  const size = Math.max(0, Math.floor(totalCards));
  if (size === 0) return 0;
  return Math.max(100, Math.round(size * 100 * RARITY_REWARD_MULTIPLIER[rarestTier]));
}

/** Rarest tier in a set of card rarities (COMMON when empty). */
export function rarestInSet(rarities: readonly RarityTier[]): RarityTier {
  let best: RarityTier = 'COMMON';
  for (const rarity of rarities) {
    if (rarityRank(rarity) > rarityRank(best)) best = rarity;
  }
  return best;
}

export interface SetProgress {
  category: string;
  owned: number;
  total: number;
  /** Whole percent, floored; 0 when the set is empty. */
  percent: number;
  complete: boolean;
}

/** Progress snapshot for one set. Owned counts clamp to total. */
export function setProgress(category: string, owned: number, total: number): SetProgress {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeOwned = Math.min(Math.max(0, Math.floor(owned)), Math.max(safeTotal, 1));
  if (safeTotal === 0) {
    return { category, owned: 0, total: 0, percent: 0, complete: false };
  }
  const clamped = Math.min(safeOwned, safeTotal);
  return {
    category,
    owned: clamped,
    total: safeTotal,
    percent: Math.floor((clamped / safeTotal) * 100),
    complete: clamped >= safeTotal,
  };
}
