/** Reference-inspired card stat formulas; exact WikiMasters DEF remains undisclosed. */
import { rarityForPageviews, SPEC_RARITY_THRESHOLDS, type RarityThreshold } from './cards/rarity';

/** Rarity tiers, ordered from most to least common. Legendary is the ceiling. */
export const RARITY_TIERS = [
  'COMMON',
  'PC',
  'RARE',
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
] as const;

export type RarityTier = (typeof RARITY_TIERS)[number];

/**
 * Human-facing labels. The key `PC` is the canonical
 * tier name in the DB; `PC` displays as "Uncommon".
 */
export const RARITY_LABELS: Record<RarityTier, string> = {
  COMMON: 'Common',
  PC: 'Uncommon',
  RARE: 'Rare',
  SUPER_RARE: 'Super Rare',
  ULTRA_RARE: 'Ultra Rare',
  LEGENDARY: 'Legendary',
};

/**
 * Compact badge codes shown on auction cards and duel matchups.
 * `PC` is the DB tier name (inherited from the French "Peu Commun" original)
 * but codes to `U`, matching its English label "Uncommon".
 */
export const RARITY_CODES: Record<RarityTier, string> = {
  COMMON: 'C',
  PC: 'U',
  RARE: 'R',
  SUPER_RARE: 'SR',
  ULTRA_RARE: 'UR',
  LEGENDARY: 'L',
};

/**
 * Backwards-compatible alias. `RARITY_LABELS` matches the Prisma enum name
 * exactly, so this reads better at call sites that talk about tiers.
 */
export const RARITY_TIER_LABEL = RARITY_LABELS;

/**
 * Flavour text for tiers whose code needs expanding in the UI.
 */
export const RARITY_FLAVOR: Partial<Record<RarityTier, string>> = {};

/** Kebab-case slug per tier, matching the Tailwind `rarity-*` colour tokens. */
export const RARITY_SLUGS: Record<RarityTier, string> = {
  COMMON: 'common',
  PC: 'pc',
  RARE: 'rare',
  SUPER_RARE: 'super-rare',
  ULTRA_RARE: 'ultra-rare',
  LEGENDARY: 'legendary',
};

/** Position of a tier in `RARITY_TIERS`. Higher means rarer. */
export function rarityRank(rarity: RarityTier): number {
  return RARITY_TIERS.indexOf(rarity);
}

/** True when `rarity` is at least as rare as `minimum`. */
export function isRarityAtLeast(rarity: RarityTier, minimum: RarityTier): boolean {
  return rarityRank(rarity) >= rarityRank(minimum);
}

// ---------------------------------------------------------------------------
// ATK - derived from article length
// ---------------------------------------------------------------------------

export const STATS_VERSION = 3;
export const DEFAULT_Q_SCORE = 25;
export const ATK_MULTIPLIERS: Record<RarityTier, number> = {
  COMMON: 0.25,
  PC: 0.4,
  RARE: 0.6,
  SUPER_RARE: 0.75,
  ULTRA_RARE: 0.9,
  LEGENDARY: 1,
};
/** The reference caps the logarithmic base before applying rarity. */
export const ATK_BASE_CAP = 10_000;
export const ATK_BASE_COEFFICIENT = 868.5;
/** Effective ceilings after the base cap and rarity multiplier. */
export const ATK_CAPS: Record<RarityTier, number> = {
  COMMON: 2500,
  PC: 4000,
  RARE: 6000,
  SUPER_RARE: 7500,
  ULTRA_RARE: 9000,
  LEGENDARY: 10000,
};
/** DEF has a 2,000-point floor so every card contributes useful starting HP. */
export const DEF_MIN = 2000;
export const DEF_MAX = 10000;
export const DEF_QUALITY_EXPONENT = 0.6;

// ---------------------------------------------------------------------------
// Rarity - derived from 30-day pageviews
// ---------------------------------------------------------------------------

/**
 * The calibrated ladder, rarest first, derived from `lib/cards/rarity.ts`.
 *
 * Kept as a named export (same shape as before) so rarity-adjacent code that
 * iterates "rarest first" keeps working; the values are the
 * English-traffic-calibrated cutoffs, not the original French-scale spec ones.
 */
export const RARITY_PAGEVIEW_THRESHOLDS: ReadonlyArray<{
  rarity: RarityTier;
  minPageviews: number;
}> = SPEC_RARITY_THRESHOLDS;

// ---------------------------------------------------------------------------
// Power rating (card sorting / collection value)
// ---------------------------------------------------------------------------

/**
 * Flat bonus folded into the power rating so that a low-stat legendary is
 * still desirable - which mirrors how real TCG grading works. This is the
 * amplified stat weighting for the top tier: Legendary lifts power far
 * beyond what ATK+DEF alone grant.
 */
export const RARITY_POWER_BONUS: Record<RarityTier, number> = {
  COMMON: 0,
  PC: 10,
  RARE: 25,
  SUPER_RARE: 50,
  ULTRA_RARE: 90,
  LEGENDARY: 150,
};

// ---------------------------------------------------------------------------
// Input / output contracts
// ---------------------------------------------------------------------------

/** Raw, un-normalised metrics for a single Wikipedia article. */
export interface WikipediaMetrics {
  /** Article wikitext length in bytes (MediaWiki `prop=info` -> `length`). */
  sizeBytes: number;
  /** Stored model score, 0–100. Missing/unavailable quality uses 25. */
  qScore?: number;
  /** Number of `<ref>` citations in the latest revision's wikitext. */
  referenceCount: number;
  /** Number of `Category:` assignments. */
  categoryCount: number;
  /** Number of links to other main-namespace articles. */
  internalLinkCount: number;
  /** Total pageviews over the trailing 30-day window. */
  pageviews30d: number;
}

/** Full, explainable stat computation for a card. */
export interface CardStats {
  atk: number;
  def: number;
  rarity: RarityTier;
  /** `atk + def + rarity bonus`; the number shown as "power" in the UI. */
  power: number;
  /**
   * Human-readable intermediate values. Surfaced on card detail pages and in
   * `npm run cards:preview` so balance changes are auditable.
   */
  breakdown: {
    atk: { raw: number; beforeClamp: number; min: number; max: number | null; multiplier: number };
    def: { quality: number; qScore: number };
    rarity: { pageviews30d: number; threshold: number };
  };
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Constrain `value` to `[min, max]`, coercing non-finite input to `min`. */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Replace non-finite or negative input with `fallback`. */
function sanitiseCount(value: number | undefined | null, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return value;
}

/** Recovered ATK curve: cap the rounded byte-length base, then apply rarity. */
export function computeAtk(articleBytes: number, rarity: RarityTier): number {
  const bytes = Math.max(1, sanitiseCount(articleBytes, 1));
  const base = Math.min(ATK_BASE_CAP, Math.round(ATK_BASE_COEFFICIENT * Math.log(bytes)));
  return Math.round(base * ATK_MULTIPLIERS[rarity]);
}
/**
 * DEF is driven by article quality. The reference's exact curve is unresolved;
 * this concave curve preserves the observed ordering and adds a 2,000-point
 * baseline so low-quality cards still contribute useful starting HP.
 */
export function computeDef(qScore: number): number {
  if (!Number.isFinite(qScore)) return DEF_MIN;
  const quality = clamp(qScore, 0, 100) / 100;
  return Math.round(DEF_MIN + (DEF_MAX - DEF_MIN) * quality ** DEF_QUALITY_EXPONENT);
}
/** Recommended quality blend: English GA/FA correspond to French ba/adq. */
export function computeQuality(pGood: number, pFeatured: number): number {
  const probability = clamp(sanitiseCount(pGood) + sanitiseCount(pFeatured), 0, 1);
  return Math.round(probability * 10000) / 100;
}

/**
 * Rarity = f(30-day pageviews), a step function over the calibrated
 * ladder (`lib/cards/rarity.ts`).
 *
 * Delegates so there is exactly one definition of the cutoffs. `LEGENDARY`
 * is the ceiling: no view count mints anything rarer.
 */
export function computeRarity(pageviews30d: number, thresholds?: readonly RarityThreshold[]): {
  rarity: RarityTier;
  threshold: number;
} {
  return rarityForPageviews(pageviews30d, thresholds);
}

/** Combined power rating. */
export function computePower(atk: number, def: number, rarity: RarityTier): number {
  return Math.round(atk) + Math.round(def) + RARITY_POWER_BONUS[rarity];
}

/**
 * The single entry point used by the rest of the app: turn raw metrics into a
 * complete, explained stat line.
 */
export function computeCardStats(metrics: WikipediaMetrics, thresholds?: readonly RarityThreshold[]): CardStats {
  const { rarity, threshold } = computeRarity(metrics.pageviews30d, thresholds);
  const qScore =
    typeof metrics.qScore === 'number' && Number.isFinite(metrics.qScore)
      ? Math.round(clamp(metrics.qScore, 0, 100) * 100) / 100
      : DEFAULT_Q_SCORE;
  const atk = computeAtk(metrics.sizeBytes, rarity);
  const def = computeDef(qScore);
  return {
    atk,
    def,
    rarity,
    power: computePower(atk, def, rarity),
    breakdown: {
      atk: {
        raw: metrics.sizeBytes,
        beforeClamp:
          Math.round(
            ATK_BASE_COEFFICIENT * Math.log(Math.max(1, sanitiseCount(metrics.sizeBytes, 1))),
          ) * ATK_MULTIPLIERS[rarity],
        min: 0,
        max: ATK_CAPS[rarity] ?? null,
        multiplier: ATK_MULTIPLIERS[rarity],
      },
      def: { quality: qScore / 100, qScore },
      rarity: { pageviews30d: metrics.pageviews30d, threshold },
    },
  };
}
