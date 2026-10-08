/**
 * lib/scoring.ts
 * ---------------------------------------------------------------------------
 * Pure, dependency-free stat math for wikidecks.
 *
 * This module is deliberately free of any I/O. It takes a bag of raw metrics
 * scraped from the Wikimedia APIs and turns it into ATK, DEF and a rarity
 * tier. Keeping it pure means the balance of the entire game can be retuned
 * (or unit-tested) without touching the network layer in `wikipedia.ts`.
 *
 * ## Why every formula uses a logarithm
 *
 * Wikipedia metrics are brutally heavy-tailed:
 *
 *   - article length spans ~500 B (stubs) to ~1.5 MB (encyclopedia entries)
 *   - 30-day pageviews span ~0 to ~50,000,000
 *   - a great article has ~300 references; a bad one has 0
 *
 * A linear mapping would make 99.9% of all cards statistically identical
 * (Common, ~0 ATK) with a handful of absurd outliers. Every curve here is
 * therefore linear in `log10`, which turns these distributions into something
 * roughly bell-shaped and makes each tier meaningfully populated.
 */

/** Rarity tiers, ordered from most to least common. */
export const RARITY_TIERS = [
  'COMMON',
  'PC',
  'RARE',
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
  'LEGENDARY_PLUS',
] as const;

export type RarityTier = (typeof RARITY_TIERS)[number];

/**
 * Human-facing labels. The keys `PC` and `LEGENDARY_PLUS` are the canonical
 * tier names in the DB; `PC` displays as "Uncommon".
 */
export const RARITY_LABELS: Record<RarityTier, string> = {
  COMMON: 'Common',
  PC: 'Uncommon',
  RARE: 'Rare',
  SUPER_RARE: 'Super Rare',
  ULTRA_RARE: 'Ultra Rare',
  LEGENDARY: 'Legendary',
  LEGENDARY_PLUS: 'Legendary+',
};

/**
 * Compact badge codes shown on auction cards and duel matchups.
 * `PC` keeps its historic code even though it displays as "Uncommon".
 */
export const RARITY_CODES: Record<RarityTier, string> = {
  COMMON: 'C',
  PC: 'PC',
  RARE: 'R',
  SUPER_RARE: 'SR',
  ULTRA_RARE: 'UR',
  LEGENDARY: 'L',
  LEGENDARY_PLUS: 'L+',
};

/**
 * Backwards-compatible alias. `RARITY_LABELS` matches the Prisma enum name
 * exactly, so this reads better at call sites that talk about tiers.
 */
export const RARITY_TIER_LABEL = RARITY_LABELS;

/**
 * Flavour text for tiers whose code needs expanding in the UI.
 */
export const RARITY_FLAVOR: Partial<Record<RarityTier, string>> = {
  LEGENDARY_PLUS: 'Beyond Legendary — nothing observed has ever qualified',
};

/** Kebab-case slug per tier, matching the Tailwind `rarity-*` colour tokens. */
export const RARITY_SLUGS: Record<RarityTier, string> = {
  COMMON: 'common',
  PC: 'pc',
  RARE: 'rare',
  SUPER_RARE: 'super-rare',
  ULTRA_RARE: 'ultra-rare',
  LEGENDARY: 'legendary',
  LEGENDARY_PLUS: 'legendary-plus',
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
// ATK — derived from article length
// ---------------------------------------------------------------------------

/** Hard bounds for a printed card stat. */
export const ATK_MIN = 10;
export const ATK_MAX = 999;

/** ATK awarded to a 1 KiB article (`ATK_LOG_FLOOR`). */
export const ATK_BASE = 20;

/**
 * ATK gained per order of magnitude of article size. Every 10x more wikitext
 * is worth +60 ATK.
 *
 * Working examples for English Wikipedia:
 *   ~2 KB  (stub)          ->  38
 *   ~10 KB (solid article) ->  80
 *   ~100 KB (detailed)     -> 140
 *   ~400 KB (encyclopedic) -> 176
 */
export const ATK_PER_DECADE = 60;

/** Reference size for the log scale: `10 ** ATK_LOG_FLOOR` = 1 KiB. */
export const ATK_LOG_FLOOR = 3;

// ---------------------------------------------------------------------------
// DEF — derived from editorial quality
// ---------------------------------------------------------------------------

export const DEF_MIN = 5;

/**
 * Ceiling for DEF. Real articles reach it only at the extreme top of the
 * quality ranges below (hundreds of references, dozens of categories,
 * >1,000 outgoing links). Kept round so the number reads well on a card.
 */
export const DEF_MAX = 250;

/**
 * Realistic range for each DEF component, used to normalise it onto [0, 1].
 *
 * ## Why linear ranges and not a saturating log
 *
 * An earlier revision used `log10(1 + n) / log10(1 + cap)`. Measured against
 * live data it was useless: every notable article scored 0.85-1.0 and nearly
 * every card came out at DEF 235-250, because real articles sit in a narrow
 * band relative to any "reasonable" cap. The curve compressed precisely where
 * the interesting differences were.
 *
 * These bounds are instead anchored to the *observed* extremes of English
 * Wikipedia (measured with `npm run cards:preview`), so the full [0, 1] range
 * is actually used and DEF discriminates between cards:
 *
 *   stub        (~5 refs, 2 cats, 10 links)   -> DEF ~10
 *   decent      (~100 refs, 20 cats, 300)     -> DEF ~60
 *   strong      (~300 refs, 60 cats, 800)     -> DEF ~180
 *   exceptional (~800 refs, 100 cats, 1,400)  -> DEF 250
 */
export const DEF_RANGES = {
  /** `<ref>` count in the latest revision. */
  reference: { min: 5, max: 500 },
  /** Number of `Category:` assignments. */
  category: { min: 2, max: 60 },
  /**
   * Links to other main-namespace articles.
   *
   * `max` sits just below the 1,500-link ceiling imposed by
   * `MAX_CONTINUATION_ROUNDS` in `wikipedia.ts`, so any article that
   * saturates pagination still saturates this range cleanly.
   */
  link: { min: 10, max: 1400 },
} as const;

/**
 * Weights applied to each quality component. They sum to 1.
 *
 * References dominate because sourcing is Wikipedia's core editorial value
 * proposition: it is the single best proxy for "is this article trustworthy",
 * which is exactly what a DEF stat should represent.
 */
export const DEF_WEIGHTS = {
  reference: 0.5,
  category: 0.25,
  link: 0.25,
} as const;

// ---------------------------------------------------------------------------
// Rarity — derived from 30-day pageviews
// ---------------------------------------------------------------------------

/**
 * Tuned against live English Wikipedia traffic (Oct 2026) so that the ladder
 * stays legible and every tier is actually reachable:
 *
 *   < 300        COMMON        the long tail of the encyclopedia
 *   < 3K         UNCOMMON      notable but niche subjects
 *   < 30K        RARE          well-known topics
 *   < 200K       SUPER_RARE    significant cultural topics
 *   < 1.2M       ULTRA_RARE    global news events ("World War II")
 *   < 5M         LEGENDARY     perennial chart-toppers ("ChatGPT")
 *   >= 5M        LEGENDARY_PLUS  reserved for breakout phenomena — nothing
 *                observed (max ~1.8M) has ever qualified
 *
 * Observed reference points: "Racket (programming language)" 3.3K,
 * "Dune (novel)" 80K, "Taylor Swift" 574K, "ChatGPT" 1.8M.
 *
 * Note Wikipedia's overall traffic has fallen substantially since 2023, so
 * these figures are well below the numbers often quoted for peak years. Re-run
 * `npm run cards:preview` before re-tuning.
 */
export const RARITY_PAGEVIEW_THRESHOLDS: ReadonlyArray<{
  rarity: RarityTier;
  minPageviews: number;
}> = [
  { rarity: 'LEGENDARY_PLUS', minPageviews: 5_000_000 },
  { rarity: 'LEGENDARY', minPageviews: 1_200_000 },
  { rarity: 'ULTRA_RARE', minPageviews: 200_000 },
  { rarity: 'SUPER_RARE', minPageviews: 30_000 },
  { rarity: 'RARE', minPageviews: 3_000 },
  { rarity: 'PC', minPageviews: 300 },
  { rarity: 'COMMON', minPageviews: 0 },
] as const;

// ---------------------------------------------------------------------------
// Power rating (card sorting / collection value)
// ---------------------------------------------------------------------------

/**
 * Flat bonus folded into the power rating so that a low-stat legendary is
 * still desirable — which mirrors how real TCG grading works. This is the
 * amplified stat weighting for the top tiers: L/L+ lift power far beyond
 * what ATK+DEF alone grant.
 */
export const RARITY_POWER_BONUS: Record<RarityTier, number> = {
  COMMON: 0,
  PC: 10,
  RARE: 25,
  SUPER_RARE: 50,
  ULTRA_RARE: 90,
  LEGENDARY: 150,
  LEGENDARY_PLUS: 220,
};

// ---------------------------------------------------------------------------
// Input / output contracts
// ---------------------------------------------------------------------------

/** Raw, un-normalised metrics for a single Wikipedia article. */
export interface WikipediaMetrics {
  /** Article wikitext length in bytes (MediaWiki `prop=info` -> `length`). */
  sizeBytes: number;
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
    atk: { raw: number; beforeClamp: number; min: number; max: number };
    def: {
      quality: number;
      reference: { count: number; score: number; weight: number };
      category: { count: number; score: number; weight: number };
      link: { count: number; score: number; weight: number };
    };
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

/**
 * Linearly map a raw count onto `[0, 1]` using an anchored realistic range.
 *
 * Straight interpolation (rather than a log curve) is deliberate: it makes the
 * DEF formula trivially explainable on a card — "your references are 30% of the
 * way from an unreferenced stub to a 500-reference feature article" — and,
 * critically, it actually spans the range that real articles occupy. See
 * `DEF_RANGES` for why the previous saturating logarithm was abandoned.
 */
export function normalizeRange(
  count: number,
  range: { readonly min: number; readonly max: number },
): number {
  const value = sanitiseCount(count);
  const span = range.max - range.min;
  if (span <= 0) return 0;
  return clamp((value - range.min) / span, 0, 1);
}

// ---------------------------------------------------------------------------
// The three stat formulas
// ---------------------------------------------------------------------------

/**
 * ATK = f(article length).
 *
 *   atk = ATK_BASE + ATK_PER_DECADE * (log10(bytes) - ATK_LOG_FLOOR)
 *
 * Linear in log10, so every additional order of magnitude of content is worth
 * the same amount of ATK. Article length is used as the attack proxy because
 * a long article has, almost by definition, more material to "act" with.
 */
export function computeAtk(sizeBytes: number): number {
  const bytes = Math.max(1, sanitiseCount(sizeBytes, 1));
  const beforeClamp = ATK_BASE + ATK_PER_DECADE * (Math.log10(bytes) - ATK_LOG_FLOOR);
  return Math.round(clamp(beforeClamp, ATK_MIN, ATK_MAX));
}

/**
 * DEF = f(editorial quality), a weighted blend of three normalised signals:
 *
 *   quality = 0.50 * norm(references, 5..500)
 *           + 0.25 * norm(categories, 2..60)
 *           + 0.25 * norm(internal links, 10..1400)
 *   def     = DEF_MIN + (DEF_MAX - DEF_MIN) * quality
 *
 * References are weighted highest because sourcing is the core of Wikipedia's
 * editorial standard. Categories reward topical breadth; internal links
 * reward integration into the encyclopedia's graph.
 */
export function computeDef(
  metrics: Pick<WikipediaMetrics, 'referenceCount' | 'categoryCount' | 'internalLinkCount'>,
): { def: number; quality: number } {
  const reference = normalizeRange(metrics.referenceCount, DEF_RANGES.reference);
  const category = normalizeRange(metrics.categoryCount, DEF_RANGES.category);
  const link = normalizeRange(metrics.internalLinkCount, DEF_RANGES.link);

  const quality = clamp(
    reference * DEF_WEIGHTS.reference + category * DEF_WEIGHTS.category + link * DEF_WEIGHTS.link,
    0,
    1,
  );

  const def = Math.round(DEF_MIN + (DEF_MAX - DEF_MIN) * quality);
  return { def: clamp(def, DEF_MIN, DEF_MAX), quality };
}

/**
 * Rarity = f(30-day pageviews), a step function over
 * `RARITY_PAGEVIEW_THRESHOLDS`.
 *
 * Thresholds are checked from rarest to most common so the first match wins.
 */
export function computeRarity(pageviews30d: number): {
  rarity: RarityTier;
  threshold: number;
} {
  const views = sanitiseCount(pageviews30d);
  for (const entry of RARITY_PAGEVIEW_THRESHOLDS) {
    if (views >= entry.minPageviews) {
      return { rarity: entry.rarity, threshold: entry.minPageviews };
    }
  }
  // Unreachable: the last threshold has minPageviews 0 and views >= 0.
  return { rarity: 'COMMON', threshold: 0 };
}

/** Combined power rating. */
export function computePower(atk: number, def: number, rarity: RarityTier): number {
  return Math.round(atk) + Math.round(def) + RARITY_POWER_BONUS[rarity];
}

/**
 * The single entry point used by the rest of the app: turn raw metrics into a
 * complete, explained stat line.
 */
export function computeCardStats(metrics: WikipediaMetrics): CardStats {
  const atkResult = computeAtk(metrics.sizeBytes);
  const atkBeforeClamp =
    ATK_BASE + ATK_PER_DECADE * (Math.log10(Math.max(1, metrics.sizeBytes || 1)) - ATK_LOG_FLOOR);

  const { def, quality } = computeDef(metrics);
  const referenceScore = normalizeRange(metrics.referenceCount, DEF_RANGES.reference);
  const categoryScore = normalizeRange(metrics.categoryCount, DEF_RANGES.category);
  const linkScore = normalizeRange(metrics.internalLinkCount, DEF_RANGES.link);
  const { rarity, threshold } = computeRarity(metrics.pageviews30d);

  return {
    atk: atkResult,
    def,
    rarity,
    power: computePower(atkResult, def, rarity),
    breakdown: {
      atk: {
        raw: metrics.sizeBytes,
        beforeClamp: Math.round(atkBeforeClamp),
        min: ATK_MIN,
        max: ATK_MAX,
      },
      def: {
        quality: Number(quality.toFixed(4)),
        reference: {
          count: metrics.referenceCount,
          score: Number(referenceScore.toFixed(4)),
          weight: DEF_WEIGHTS.reference,
        },
        category: {
          count: metrics.categoryCount,
          score: Number(categoryScore.toFixed(4)),
          weight: DEF_WEIGHTS.category,
        },
        link: {
          count: metrics.internalLinkCount,
          score: Number(linkScore.toFixed(4)),
          weight: DEF_WEIGHTS.link,
        },
      },
      rarity: { pageviews30d: metrics.pageviews30d, threshold },
    },
  };
}
