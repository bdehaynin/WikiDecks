import { describe, expect, it } from 'vitest';
import {
  computeAtk,
  computeDef,
  computeQuality,
  computeCardStats,
  computePower,
  computeRarity,
  DEF_MIN,
  RARITY_CODES,
  RARITY_LABELS,
  RARITY_POWER_BONUS,
  RARITY_SLUGS,
  RARITY_TIERS,
  rarityRank,
  isRarityAtLeast,
} from './scoring';

describe('WikiMasters attack', () => {
  it.each([
    ['COMMON', 2000],
    ['PC', 3200],
    ['RARE', 4799],
    ['SUPER_RARE', 5999],
    ['ULTRA_RARE', 7199],
    ['LEGENDARY', 7999],
  ] as const)('scores a 10 KB %s article as %i', (rarity, expected) => {
    expect(computeAtk(10000, rarity)).toBe(expected);
  });
  it.each([
    ['PC', 4000],
    ['RARE', 6000],
    ['SUPER_RARE', 7500],
    ['ULTRA_RARE', 9000],
    ['LEGENDARY', 10000],
  ] as const)('caps %s at %i', (rarity, cap) => {
    expect(computeAtk(1000000, rarity)).toBe(cap);
    expect(computeAtk(10000000, rarity)).toBe(cap);
  });
  it('caps Common at 2,500 after the shared base cap', () => expect(computeAtk(1000000, 'COMMON')).toBe(2500));
  it('caps the common base before applying the rarity multiplier', () => expect(computeAtk(1000000, 'RARE')).toBe(6000));
  it('rounds logarithmic values', () => expect(computeAtk(98088, 'RARE')).toBe(5989));
  it.each([0, -1, NaN, Infinity])('handles invalid article size %s', (size) =>
    expect(computeAtk(size, 'RARE')).toBe(0),
  );
});
describe('WikiMasters defence', () => {
  it.each([
    [0, 2000],
    [25, 5482],
    [50, 7278],
    [100, 10000],
    [0.1, 2127],
  ])('maps quality %s to %s', (q, def) => expect(computeDef(q)).toBe(def));
  it.each([NaN, Infinity, -5])('handles invalid quality %s at the defensive floor', (q) =>
    expect(computeDef(q)).toBe(DEF_MIN),
  );
  it('caps quality at 100', () => expect(computeDef(200)).toBe(10000));
  it('blends GA/FA probabilities to two decimals', () =>
    expect(computeQuality(0.4342148266, 0.452804574)).toBe(88.7));
});
describe('card composition', () => {
  const metrics = {
    sizeBytes: 10000,
    referenceCount: 0,
    categoryCount: 0,
    internalLinkCount: 0,
    pageviews30d: 80000,
    qScore: 50,
  };
  it('determines rarity before applying its attack multiplier', () => {
    const card = computeCardStats(metrics);
    expect(card).toMatchObject({ rarity: 'SUPER_RARE', atk: 5999, def: 7278, power: 13327 });
    expect(card.breakdown.def).toEqual({ quality: 0.5, qScore: 50 });
  });
  it('defaults unavailable quality to 25', () =>
    expect(computeCardStats({ ...metrics, qScore: undefined }).def).toBe(5482));
  it('keeps genuine zero quality', () =>
    expect(computeCardStats({ ...metrics, qScore: 0 }).def).toBe(DEF_MIN));
  it('does not use the old structural proxy', () =>
    expect(
      computeCardStats({
        ...metrics,
        referenceCount: 1000,
        categoryCount: 100,
        internalLinkCount: 1000,
      }).def,
    ).toBe(7278));
});
describe('computeRarity', () => {
  it.each([
    // [pageviews, expected tier] - every boundary, both sides (calibrated ladder).
    [0, 'COMMON'],
    [999, 'COMMON'],
    [1_000, 'PC'],
    [9_999, 'PC'],
    [10_000, 'RARE'],
    [49_999, 'RARE'],
    [50_000, 'SUPER_RARE'],
    [149_999, 'SUPER_RARE'],
    [150_000, 'ULTRA_RARE'],
    [499_999, 'ULTRA_RARE'],
    [500_000, 'LEGENDARY'],
    [50_000_000, 'LEGENDARY'],
  ])('maps %i pageviews to %s', (views, expected) => {
    expect(computeRarity(views).rarity).toBe(expected);
  });

  it('caps the ladder at LEGENDARY', () => {
    expect(computeRarity(50_000_000).rarity).toBe('LEGENDARY');
  });

  it('reports the threshold that was actually crossed', () => {
    expect(computeRarity(95_000)).toEqual({ rarity: 'SUPER_RARE', threshold: 50_000 });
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
    expect(computePower(0, DEF_MIN, 'LEGENDARY')).toBe(
      computePower(0, DEF_MIN, 'COMMON') + RARITY_POWER_BONUS.LEGENDARY,
    );
  });

  it('caps power at the Legendary bonus', () => {
    expect(computePower(100, 80, 'LEGENDARY')).toBe(100 + 80 + 150);
    expect(RARITY_POWER_BONUS.LEGENDARY).toBeGreaterThan(RARITY_POWER_BONUS.ULTRA_RARE);
  });

  it('labels PC as Uncommon and codes every rarity', () => {
    expect(RARITY_LABELS.PC).toBe('Uncommon');
    expect(RARITY_LABELS.LEGENDARY).toBe('Legendary');
    expect(RARITY_CODES).toEqual({
      COMMON: 'C',
      PC: 'U',
      RARE: 'R',
      SUPER_RARE: 'SR',
      ULTRA_RARE: 'UR',
      LEGENDARY: 'L',
    });
  });
});

describe('rarity ordering', () => {
  it('lists all six rarities from most to least common', () => {
    expect([...RARITY_TIERS]).toEqual([
      'COMMON',
      'PC',
      'RARE',
      'SUPER_RARE',
      'ULTRA_RARE',
      'LEGENDARY',
    ]);
  });

  it('ranks strictly increasing with rarity', () => {
    const ranks = RARITY_TIERS.map(rarityRank);
    expect(ranks).toEqual([0, 1, 2, 3, 4, 5]);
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
});
