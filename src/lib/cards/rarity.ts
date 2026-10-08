/**
 * lib/cards/rarity.ts
 * ---------------------------------------------------------------------------
 * Pageview-based rarity thresholds, per the WikiMasters spec.
 *
 * `Card.rarity` maps deterministically from trailing-30-day Wikipedia
 * pageviews (the spec's "monthly pageviews"):
 *
 *   < 50          COMMON      (C)
 *   50 – 249      PC          (PC, displays as "Uncommon")
 *   250 – 999     RARE        (R)
 *   1,000 – 4,999 SUPER_RARE  (SR)
 *   5,000 – 19,999 ULTRA_RARE (UR)
 *   20,000+       LEGENDARY   (L)
 *
 * This module is the single source of truth for the ladder. `lib/scoring.ts`
 * delegates its `computeRarity` here so card generation, the seed and the
 * preview script cannot disagree about what a view count means.
 *
 * ## LEGENDARY_PLUS
 *
 * The Prisma enum carries a seventh tier (`LEGENDARY_PLUS`) that predates
 * this calibration and may exist on old rows. It is *not* part of the spec
 * ladder above and no pageview count maps to it — it is reserved, exactly as
 * before, for something beyond Legendary. All tables that must name every
 * tier (power bonuses, pack weights, colour tokens) keep their entry; only
 * the pageview mapping stops at LEGENDARY.
 */

import type { RarityTier } from '../scoring';

/** Spec tiers in ascending order, excluding the reserved LEGENDARY_PLUS. */
export const SPEC_RARITY_ORDER: ReadonlyArray<RarityTier> = [
  'COMMON',
  'PC',
  'RARE',
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
] as const;

/**
 * Minimum monthly pageviews for each spec tier, rarest first so the first
 * match wins. Boundaries are inclusive on the way up: 50 views is PC, 250
 * is RARE, 1,000 is SUPER_RARE, 5,000 is ULTRA_RARE, 20,000 is LEGENDARY.
 */
export const SPEC_RARITY_THRESHOLDS: ReadonlyArray<{
  rarity: RarityTier;
  minPageviews: number;
}> = [
  { rarity: 'LEGENDARY', minPageviews: 20_000 },
  { rarity: 'ULTRA_RARE', minPageviews: 5_000 },
  { rarity: 'SUPER_RARE', minPageviews: 1_000 },
  { rarity: 'RARE', minPageviews: 250 },
  { rarity: 'PC', minPageviews: 50 },
  { rarity: 'COMMON', minPageviews: 0 },
] as const;

/** Lowest view count that leaves Common (50/month). */
export const COMMON_CEILING = 50;

/** Lowest view count that reaches Legendary (20,000/month). */
export const LEGENDARY_FLOOR = 20_000;

/**
 * Map a monthly pageview count onto the spec ladder.
 *
 * Non-finite and negative inputs sanitise to zero (Common): a missing metric
 * must never mint rarity. Returns the tier plus the threshold actually
 * crossed, so callers can explain the grade ("12,400 views ≥ 5,000 UR").
 */
export function rarityForPageviews(pageviews: number): {
  rarity: RarityTier;
  threshold: number;
} {
  const views =
    typeof pageviews === 'number' && Number.isFinite(pageviews) && pageviews > 0 ? pageviews : 0;
  for (const entry of SPEC_RARITY_THRESHOLDS) {
    if (views >= entry.minPageviews) {
      return { rarity: entry.rarity, threshold: entry.minPageviews };
    }
  }
  // Unreachable: the last threshold admits everything at 0.
  return { rarity: 'COMMON', threshold: 0 };
}
