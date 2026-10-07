/**
 * lib/scoring.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the stat engine.
 *
 * These pin the tuning, not just the code. Every threshold, constant and
 * worked example asserted here was calibrated against live Wikipedia data
 * (see `npm run cards:preview`); if a test fails after a retune, that is the
 * suite doing its job — update the test *and* the README tables together.
 *
 * No I/O, no database, no network: `vitest run` works on a fresh clone.
 */

import { describe, expect, it } from 'vitest';

import {
  ATK_BASE,
  ATK_LOG_FLOOR,
  ATK_MAX,
  ATK_MIN,
  ATK_PER_DECADE,
  clamp,
  computeAtk,
  computeCardStats,
  computeDef,
  computePower,
  computeRarity,
  DEF_MAX,
  DEF_MIN,
  DEF_RANGES,
  DEF_WEIGHTS,
  isRarityAtLeast,
  normalizeRange,
  RARITY_CODES,
  RARITY_LABELS,
  RARITY_POWER_BONUS,
  RARITY_SLUGS,
  RARITY_TIERS,
  rarityRank,
  type RarityTier,
  type WikipediaMetrics,
} from './scoring';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

describe('clamp', () => {
  it('passes values inside the range through untouched', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });

  it('pins out-of-range values to the nearest bound', () => {
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });

  it('coerces non-finite input to the minimum instead of leaking NaN', () => {
    expect(clamp(NaN, 2, 9)).toBe(2);
    expect(clamp(Infinity, 2, 9)).toBe(2);
    expect(clamp(-Infinity, 2, 9)).toBe(2);
  });
});

describe('normalizeRange', () => {
  const range = { min: 5, max: 500 } as const;

  it('maps the bounds to exactly 0 and 1', () => {
    expect(normalizeRange(5, range)).toBe(0);
    expect(normalizeRange(500, range)).toBe(1);
  });

  it('interpolates linearly between the bounds', () => {
    // Midpoint of 5..500.
    expect(normalizeRange(252.5, range)).toBeCloseTo(0.5, 10);
  });

  it('clamps values outside the range instead of extrapolating', () => {
    expect(normalizeRange(0, range)).toBe(0);
    expect(normalizeRange(-100, range)).toBe(0);
    expect(normalizeRange(10_000, range)).toBe(1);
  });

  it('returns 0 for a degenerate range rather than dividing by zero', () => {
    expect(normalizeRange(50, { min: 10, max: 10 })).toBe(0);
    expect(normalizeRange(50, { min: 20, max: 10 })).toBe(0);
  });

  it('treats garbage input as zero', () => {
    expect(normalizeRange(NaN, range)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// ATK
// ---------------------------------------------------------------------------

describe('computeAtk', () => {
  it.each([
    // [bytes, expected] — the worked examples from the module docs.
    [2_000, 38], // ~2 KB stub
    [10_000, 80], // ~10 KB solid article
    [100_000, 140], // ~100 KB detailed article
    [400_000, 176], // ~400 KB encyclopedic entry
  ])('maps %i bytes to %i ATK', (bytes, expected) => {
    expect(computeAtk(bytes)).toBe(expected);
  });

  it('floors degenerate input at ATK_MIN instead of going negative', () => {
    expect(computeAtk(0)).toBe(ATK_MIN);
    expect(computeAtk(-500)).toBe(ATK_MIN);
    expect(computeAtk(NaN)).toBe(ATK_MIN);
    // 1 byte: 20 + 60 * (0 - 3) = -160 -> clamped.
    expect(computeAtk(1)).toBe(ATK_MIN);
  });

  it('caps absurd sizes at ATK_MAX', () => {
    expect(computeAtk(1e30)).toBe(ATK_MAX);
    // 1e20: 20 + 60 * (20 - 3) = 1040 -> clamped.
    expect(computeAtk(1e20)).toBe(ATK_MAX);
  });

  it('awards ATK_BASE to exactly a 1 KiB article', () => {
    expect(computeAtk(10 ** ATK_LOG_FLOOR)).toBe(ATK_BASE);
  });

  it('gives the same ATK per decade of article size', () => {
    // Log-linearity: 10x the bytes is always worth ATK_PER_DECADE more.
    const small = ATK_BASE + ATK_PER_DECADE * (Math.log10(5_000) - ATK_LOG_FLOOR);
    const large = ATK_BASE + ATK_PER_DECADE * (Math.log10(50_000) - ATK_LOG_FLOOR);
    expect(computeAtk(50_000) - computeAtk(5_000)).toBe(Math.round(large) - Math.round(small));
    expect(large - small).toBeCloseTo(ATK_PER_DECADE, 10);
  });

  it('always returns an integer within bounds', () => {
    for (const bytes of [3, 999, 12_345, 2_500_000]) {
      const atk = computeAtk(bytes);
      expect(Number.isInteger(atk)).toBe(true);
      expect(atk).toBeGreaterThanOrEqual(ATK_MIN);
      expect(atk).toBeLessThanOrEqual(ATK_MAX);
    }
  });
});

// ---------------------------------------------------------------------------
// DEF
// ---------------------------------------------------------------------------

describe('computeDef', () => {
  it('scores a bare stub at the floor', () => {
    const { def, quality } = computeDef({
      referenceCount: 0,
      categoryCount: 0,
      internalLinkCount: 0,
    });
    expect(def).toBe(DEF_MIN);
    expect(quality).toBe(0);
  });

  it('scores the documented "decent article" at ~60 DEF', () => {
    const { def } = computeDef({ referenceCount: 100, categoryCount: 20, internalLinkCount: 300 });
    expect(def).toBe(60);
  });

  it('caps an exceptional article at DEF_MAX', () => {
    const { def, quality } = computeDef({
      referenceCount: 800,
      categoryCount: 100,
      internalLinkCount: 1400,
    });
    expect(def).toBe(DEF_MAX);
    expect(quality).toBe(1);
  });

  it('discriminates across the realistic band instead of clustering at the top', () => {
    // The regression this tuning exists to prevent: the old saturating log
    // scored every notable article 235-250.
    const weak = computeDef({ referenceCount: 40, categoryCount: 10, internalLinkCount: 150 }).def;
    const strong = computeDef({
      referenceCount: 300,
      categoryCount: 60,
      internalLinkCount: 800,
    }).def;
    expect(strong - weak).toBeGreaterThan(80);
    expect(weak).toBeLessThan(150);
  });

  it('weights references heaviest', () => {
    const refsOnly = computeDef({
      referenceCount: DEF_RANGES.reference.max,
      categoryCount: 0,
      internalLinkCount: 0,
    });
    const catsOnly = computeDef({
      referenceCount: 0,
      categoryCount: DEF_RANGES.category.max,
      internalLinkCount: 0,
    });
    expect(refsOnly.quality).toBeCloseTo(DEF_WEIGHTS.reference, 10);
    expect(catsOnly.quality).toBeCloseTo(DEF_WEIGHTS.category, 10);
    expect(refsOnly.def).toBeGreaterThan(catsOnly.def);
  });

  it('treats garbage input as a stub, not a crash', () => {
    const { def } = computeDef({
      referenceCount: NaN,
      categoryCount: -5,
      internalLinkCount: NaN,
    });
    expect(def).toBe(DEF_MIN);
  });
});

// ---------------------------------------------------------------------------
// Rarity
// ---------------------------------------------------------------------------

describe('computeRarity', () => {
  it.each([
    // [pageviews, expected tier] — every boundary, both sides.
    [0, 'COMMON'],
    [299, 'COMMON'],
    [300, 'PC'],
    [2_999, 'PC'],
    [3_000, 'RARE'],
    [29_999, 'RARE'],
    [30_000, 'SUPER_RARE'],
    [199_999, 'SUPER_RARE'],
    [200_000, 'ULTRA_RARE'],
    [1_199_999, 'ULTRA_RARE'],
    [1_200_000, 'LEGENDARY'],
    [4_999_999, 'LEGENDARY'],
    [5_000_000, 'LEGENDARY_PLUS'],
    [50_000_000, 'LEGENDARY_PLUS'],
  ])('maps %i pageviews to %s', (views, expected) => {
    expect(computeRarity(views).rarity).toBe(expected);
  });

  it('matches the observed live reference points', () => {
    // Measured Oct 2026 via `npm run cards:preview`. If Wikipedia traffic
    // shifts enough to move these, the thresholds need retuning — not the test.
    expect(computeRarity(3_300).rarity).toBe('RARE'); // Racket (programming language)
    expect(computeRarity(80_000).rarity).toBe('SUPER_RARE'); // Dune (novel)
    expect(computeRarity(574_000).rarity).toBe('ULTRA_RARE'); // Taylor Swift
    expect(computeRarity(1_800_000).rarity).toBe('LEGENDARY'); // ChatGPT
  });

  it('reports the threshold that was actually crossed', () => {
    expect(computeRarity(45_000)).toEqual({ rarity: 'SUPER_RARE', threshold: 30_000 });
    expect(computeRarity(0)).toEqual({ rarity: 'COMMON', threshold: 0 });
  });

  it('treats missing or hostile input as zero views', () => {
    expect(computeRarity(NaN).rarity).toBe('COMMON');
    expect(computeRarity(-100).rarity).toBe('COMMON');
  });
});

// ---------------------------------------------------------------------------
// Power and tier helpers
// ---------------------------------------------------------------------------

describe('computePower', () => {
  it('adds atk, def and the rarity bonus', () => {
    expect(computePower(100, 80, 'COMMON')).toBe(180);
    expect(computePower(100, 80, 'RARE')).toBe(205);
    expect(computePower(100, 80, 'LEGENDARY')).toBe(330);
  });

  it('makes rarity matter at equal stats', () => {
    // Same body, different tier: the legendary bonus (150) must show up.
    // Note what this does *not* claim: a 10/5 legendary (165) still loses to a
    // 200/200 common (400). The bonus rewards rarity; it does not erase stats.
    expect(computePower(ATK_MIN, DEF_MIN, 'LEGENDARY')).toBe(
      computePower(ATK_MIN, DEF_MIN, 'COMMON') + RARITY_POWER_BONUS.LEGENDARY,
    );
  });

  it('amplifies Legendary+ beyond Legendary', () => {
    expect(computePower(100, 80, 'LEGENDARY_PLUS')).toBe(100 + 80 + 220);
    expect(RARITY_POWER_BONUS.LEGENDARY_PLUS).toBeGreaterThan(RARITY_POWER_BONUS.LEGENDARY);
  });

  it('labels PC as Uncommon and codes every tier', () => {
    expect(RARITY_LABELS.PC).toBe('Uncommon');
    expect(RARITY_LABELS.LEGENDARY_PLUS).toBe('Legendary+');
    expect(RARITY_CODES).toEqual({
      COMMON: 'C',
      PC: 'PC',
      RARE: 'R',
      SUPER_RARE: 'SR',
      ULTRA_RARE: 'UR',
      LEGENDARY: 'L',
      LEGENDARY_PLUS: 'L+',
    });
  });
});

describe('rarity ordering', () => {
  it('lists all seven tiers from most to least common', () => {
    expect([...RARITY_TIERS]).toEqual([
      'COMMON',
      'PC',
      'RARE',
      'SUPER_RARE',
      'ULTRA_RARE',
      'LEGENDARY',
      'LEGENDARY_PLUS',
    ]);
  });

  it('ranks strictly increasing with rarity', () => {
    const ranks = RARITY_TIERS.map(rarityRank);
    expect(ranks).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('compares tiers inclusively', () => {
    expect(isRarityAtLeast('RARE', 'RARE')).toBe(true);
    expect(isRarityAtLeast('LEGENDARY', 'COMMON')).toBe(true);
    expect(isRarityAtLeast('COMMON', 'PC')).toBe(false);
  });

  it('covers every tier in labels, slugs and power bonuses', () => {
    for (const tier of RARITY_TIERS) {
      expect(typeof RARITY_LABELS[tier]).toBe('string');
      expect(RARITY_SLUGS[tier]).toMatch(/^[a-z-]+$/);
      expect(typeof RARITY_POWER_BONUS[tier]).toBe('number');
    }
  });

  it('keeps DEF weights summing to exactly 1', () => {
    expect(DEF_WEIGHTS.reference + DEF_WEIGHTS.category + DEF_WEIGHTS.link).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Full stat line
// ---------------------------------------------------------------------------

const REALISTIC: WikipediaMetrics = {
  sizeBytes: 159_100, // Dune (novel), Oct 2026
  referenceCount: 244,
  categoryCount: 52,
  internalLinkCount: 1070,
  pageviews30d: 80_000,
};

describe('computeCardStats', () => {
  it('agrees with the individual formulas', () => {
    const stats = computeCardStats(REALISTIC);
    expect(stats.atk).toBe(computeAtk(REALISTIC.sizeBytes));
    expect(stats.def).toBe(computeDef(REALISTIC).def);
    expect(stats.rarity).toBe(computeRarity(REALISTIC.pageviews30d).rarity);
    expect(stats.power).toBe(computePower(stats.atk, stats.def, stats.rarity));
  });

  it('scores the reference article as a strong Super Rare', () => {
    const stats = computeCardStats(REALISTIC);
    expect(stats.rarity).toBe('SUPER_RARE');
    expect(stats.atk).toBe(152);
    expect(stats.def).toBe(164);
    expect(stats.power).toBe(stats.atk + stats.def + RARITY_POWER_BONUS.SUPER_RARE);
  });

  it('exposes an auditable breakdown', () => {
    const stats = computeCardStats(REALISTIC);
    expect(stats.breakdown.atk).toEqual({
      raw: REALISTIC.sizeBytes,
      beforeClamp: expect.any(Number),
      min: ATK_MIN,
      max: ATK_MAX,
    });
    expect(stats.breakdown.def.reference).toMatchObject({
      count: REALISTIC.referenceCount,
      weight: DEF_WEIGHTS.reference,
    });
    expect(stats.breakdown.def.quality).toBeGreaterThan(0);
    expect(stats.breakdown.def.quality).toBeLessThanOrEqual(1);
    expect(stats.breakdown.rarity).toEqual({
      pageviews30d: REALISTIC.pageviews30d,
      threshold: 30_000,
    });
  });

  it('never emits out-of-bounds stats, even for hostile input', () => {
    const stats = computeCardStats({
      sizeBytes: NaN,
      referenceCount: -1,
      categoryCount: Infinity,
      internalLinkCount: NaN,
      pageviews30d: -999,
    });
    expect(stats.atk).toBeGreaterThanOrEqual(ATK_MIN);
    expect(stats.atk).toBeLessThanOrEqual(ATK_MAX);
    expect(stats.def).toBeGreaterThanOrEqual(DEF_MIN);
    expect(stats.def).toBeLessThanOrEqual(DEF_MAX);
    expect(RARITY_TIERS).toContain(stats.rarity);
    expect(Number.isInteger(stats.power)).toBe(true);
  });

  it('keeps tier type and label maps in sync', () => {
    const stats = computeCardStats(REALISTIC);
    const tier: RarityTier = stats.rarity;
    expect(RARITY_LABELS[tier]).toBeTruthy();
    expect(RARITY_SLUGS[tier]).toBeTruthy();
  });
});
