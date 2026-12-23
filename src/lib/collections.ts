/**
 * lib/collections.ts
 * ---------------------------------------------------------------------------
 * Category-set completion and reward math.
 *
 * Pure module - no I/O. A set is complete when the player owns every card
 * whose direct topic membership matches; the coin reward scales with set size and
 * peaks with the set's rarest tier, so finishing a Legendary shelf pays
 * like one. The claim route enforces all of this transactionally; this file
 * computes the numbers both sides agree on.
 */

import { rarityRank, type RarityTier } from './scoring';

/**
 * Reward multiplier keyed off the rarest tier present in the set. The
 * premium stays modest so a large completion is useful without replacing
 * coins earned through play and auctions.
 */
export const RARITY_REWARD_MULTIPLIER: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 1.1,
  RARE: 1.25,
  SUPER_RARE: 1.5,
  ULTRA_RARE: 1.75,
  LEGENDARY: 2,
};

/**
 * Coin reward for completing a set.
 *
 *   Reward = totalCards × 15 × multiplier(rarest tier in set)
 *
 * Rounded to whole coins. A 50-coin floor keeps tiny sets worth claiming.
 */
export function setReward(totalCards: number, rarestTier: RarityTier): number {
  const size = Math.max(0, Math.floor(totalCards));
  if (size === 0) return 0;
  return Math.max(50, Math.round(size * 15 * RARITY_REWARD_MULTIPLIER[rarestTier]));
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

/** Largest share of a set that can be missing a card and still be written off. */
const MAX_GONE_SHARE = 0.05;

/**
 * How many cards complete a set. Wikipedia renames, merges and deletes
 * articles after a set is published, and those never get a card: counting
 * them would leave the set, its coins and its title out of everyone's reach.
 * A set missing more than a sliver is still being imported and counts in full.
 */
export function collectableTotal(members: number, withCard: number): number {
  const gone = members - withCard;
  return gone > 0 && gone <= members * MAX_GONE_SHARE ? withCard : members;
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
