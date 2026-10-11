/**
 * lib/cards/rarity.ts
 * ---------------------------------------------------------------------------
 * Pageview-based rarity thresholds, calibrated to English Wikipedia traffic.
 *
 * `Card.rarity` maps deterministically from trailing-30-day Wikipedia
 * pageviews:
 *
 *   < 1,000            COMMON      (C)
 *   1,000 - 9,999      PC          (PC, displays as "Uncommon")
 *   10,000 - 49,999    RARE        (R)
 *   50,000 - 149,999   SUPER_RARE  (SR)
 *   150,000 - 499,999  ULTRA_RARE  (UR)
 *   500,000+           LEGENDARY   (L)
 *
 * ## Why these cutoffs, and not the WikiMasters spec's
 *
 * The original spec ladder (Legendary at 20,000/mo) assumed French-scale
 * traffic, but this catalogue is minted from English Wikipedia, which runs
 * an order of magnitude hotter. Measured over the full ~280-article seed
 * catalogue (11 Sep - 10 Oct 2026, per-article REST API): min 13, p10 29K,
 * p25 51K, p50 95K, p75 152K, p90 264K, max 1.5M. Under the old ladder 255
 * of 271 sampled cards minted Legendary - the ladder was meaningless.
 *
 * These cutoffs sit on the measured catalogue quartiles and yield roughly
 * C 1% / PC 2% / R 22% / SR 49% / UR 22% / L 4% over the iconic pool. The
 * long tail of on-demand mints (any Wikipedia article; the global median
 * sits in the low hundreds) fills Common/PC, so Common stays the baseline
 * game-wide while Legendary is a genuine chase set (~12 catalogue cards).
 *
 * Re-tune with `npm run cards:preview` when traffic shifts, and keep the
 * measurement window above honest when you do.
 *
 * This module is the single source of truth for the ladder. `lib/scoring.ts`
 * delegates its `computeRarity` here so card generation, the seed and the
 * preview script cannot disagree about what a view count means.
 */

import type { RarityTier } from '../scoring';

/** Spec tiers in ascending order. Legendary is the ceiling. */
export const SPEC_RARITY_ORDER: ReadonlyArray<RarityTier> = [
  'COMMON',
  'PC',
  'RARE',
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
] as const;

/**
 * Minimum monthly pageviews for each tier, rarest first so the first
 * match wins. Boundaries are inclusive on the way up: 1,000 views is PC,
 * 10,000 is RARE, 50,000 is SUPER_RARE, 150,000 is ULTRA_RARE, 500,000 is
 * LEGENDARY.
 */
export const SPEC_RARITY_THRESHOLDS: ReadonlyArray<{
  rarity: RarityTier;
  minPageviews: number;
}> = [
  { rarity: 'LEGENDARY', minPageviews: 500_000 },
  { rarity: 'ULTRA_RARE', minPageviews: 150_000 },
  { rarity: 'SUPER_RARE', minPageviews: 50_000 },
  { rarity: 'RARE', minPageviews: 10_000 },
  { rarity: 'PC', minPageviews: 1_000 },
  { rarity: 'COMMON', minPageviews: 0 },
] as const;

/** Lowest view count that leaves Common (1,000/month). */
export const COMMON_CEILING = 1_000;

/** Lowest view count that reaches Legendary (500,000/month). */
export const LEGENDARY_FLOOR = 500_000;

/**
 * Map a monthly pageview count onto the spec ladder.
 *
 * Non-finite and negative inputs sanitise to zero (Common): a missing metric
 * must never mint rarity. Returns the tier plus the threshold actually
 * crossed, so callers can explain the grade ("95,000 views ≥ 50,000 SR").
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
