/**
 * lib/packs/rules.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for pack definitions and the seeded draw.
 *
 * The property under test is determinism: the same seed must always produce
 * the same opening, because that is what stops a reveal endpoint being
 * re-rolled by refreshing the page. Distribution tests use fixed seeds, so
 * they are stable - no flaky randomness here.
 */

import { describe, expect, it } from 'vitest';

import {
  createRandom,
  drawRarity,
  ensureMinimumRarity,
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_DEFINITION,
  STANDARD_BOOSTER_GUARANTEED_MINIMUM,
  getPack,
  hashSeed,
  highestRarity,
  OFFICIAL_DROP_WEIGHTS,
  packOddsForTier,
  PACKS,
  rollBoosterRarities,
  rollPackRarities,
  tierProbability,
  totalWeight,
  type PackDefinition,
} from './index';
import { RARITY_TIERS } from '../scoring';
import type { RarityTier } from '../scoring';

const STARTER = getPack('starter-folio');

const ALL_COMMON: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 0,
  RARE: 0,
  SUPER_RARE: 0,
  ULTRA_RARE: 0,
  LEGENDARY: 0,
};

// ---------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------

describe('PACKS', () => {
  it('defines three purchasable packs with sane costs and sizes', () => {
    expect(PACKS.map((pack) => pack.id)).toEqual([
      'starter-folio',
      'frontier-pack',
      'encyclopedic-vault',
    ]);
    for (const pack of PACKS) {
      expect(pack.cardCount).toBeGreaterThan(0);
      expect(pack.cost).toBeGreaterThan(0);
      expect(totalWeight(pack.weights)).toBeGreaterThan(0);
    }
  });

  it('prices packs increasingly with generosity', () => {
    const [starter, frontier, vault] = PACKS as [PackDefinition, PackDefinition, PackDefinition];
    expect(starter.cost).toBeLessThan(frontier.cost);
    expect(frontier.cost).toBeLessThan(vault.cost);
    // The expensive pack must actually be more generous at the top end.
    expect(tierProbability(vault, 'LEGENDARY')).toBeGreaterThan(
      tierProbability(starter, 'LEGENDARY'),
    );
  });

  it('publishes per-card columns summing strictly to 100%', () => {
    for (const pack of PACKS) {
      const total = RARITY_TIERS.reduce((sum, tier) => sum + tierProbability(pack, tier), 0);
      expect(total).toBeCloseTo(100, 8);
    }
    const official = RARITY_TIERS.reduce(
      (sum, tier) => sum + tierProbability(STANDARD_BOOSTER_DEFINITION, tier),
      0,
    );
    expect(official).toBeCloseTo(100, 8);
  });

  it('progresses upper-tier odds logically up the ladder', () => {
    const [starter, frontier, vault] = PACKS as [PackDefinition, PackDefinition, PackDefinition];
    for (const tier of ['SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'] as const) {
      expect(tierProbability(frontier, tier)).toBeGreaterThan(tierProbability(starter, tier));
      expect(tierProbability(vault, tier)).toBeGreaterThan(tierProbability(frontier, tier));
    }
  });
});

describe('getPack', () => {
  it('returns the pack for a known id', () => {
    expect(getPack('starter-folio').name).toBe('Starter Folio');
  });

  it('throws a helpful error for an unknown id', () => {
    expect(() => getPack('free-money')).toThrow(/Unknown pack "free-money"/);
  });
});

describe('totalWeight', () => {
  it('sums the tier weights', () => {
    // 7000 + 2000 + 800 + 180 + 18 + 2.
    expect(totalWeight(STARTER.weights)).toBe(10_000);
  });

  it('ignores negative weights instead of corrupting the total', () => {
    expect(totalWeight({ ...ALL_COMMON, PC: -50 })).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------

describe('hashSeed', () => {
  it('is stable for the same input', () => {
    expect(hashSeed('pack:abc-123')).toBe(hashSeed('pack:abc-123'));
  });

  it('returns an unsigned 32-bit integer', () => {
    for (const input of ['', 'a', 'starter-folio:deadbeef', 'x'.repeat(500)]) {
      const hash = hashSeed(input);
      expect(Number.isInteger(hash)).toBe(true);
      expect(hash).toBeGreaterThanOrEqual(0);
      expect(hash).toBeLessThan(2 ** 32);
    }
  });

  it('distinguishes different inputs', () => {
    const hashes = new Set(['a', 'b', 'c', 'seed-1', 'seed-2'].map(hashSeed));
    expect(hashes.size).toBe(5);
  });
});

describe('createRandom', () => {
  it('replays the same sequence for the same seed', () => {
    const first = createRandom(42);
    const second = createRandom(42);
    expect(Array.from({ length: 10 }, () => first())).toEqual(
      Array.from({ length: 10 }, () => second()),
    );
  });

  it('emits floats in [0, 1)', () => {
    const random = createRandom(7);
    for (let i = 0; i < 1000; i += 1) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('diverges for different seeds', () => {
    const a = Array.from({ length: 5 }, () => createRandom(1)());
    const b = Array.from({ length: 5 }, () => createRandom(2)());
    expect(a).not.toEqual(b);
  });
});

// ---------------------------------------------------------------------------
// Draws
// ---------------------------------------------------------------------------

describe('drawRarity', () => {
  it('always returns the only weighted tier', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(drawRarity(ALL_COMMON, createRandom(i))).toBe('COMMON');
    }
  });

  it('honours exact stubbed rolls', () => {
    const weights: Record<RarityTier, number> = {
      ...ALL_COMMON,
      COMMON: 70,
      PC: 20,
      RARE: 10,
    };
    // Roll is scaled by the total (100): 0 -> COMMON, 0.7 -> PC, 0.9 -> RARE.
    expect(drawRarity(weights, () => 0)).toBe('COMMON');
    expect(drawRarity(weights, () => 0.699)).toBe('COMMON');
    expect(drawRarity(weights, () => 0.7)).toBe('PC');
    expect(drawRarity(weights, () => 0.9)).toBe('RARE');
    expect(drawRarity(weights, () => 0.99999)).toBe('RARE');
  });

  it('skips zero-weight tiers entirely', () => {
    const weights: Record<RarityTier, number> = { ...ALL_COMMON, PC: 0, LEGENDARY: 0 };
    for (let i = 0; i < 200; i += 1) {
      expect(drawRarity(weights, createRandom(i))).toBe('COMMON');
    }
  });

  it('throws when nothing can be drawn', () => {
    const empty: Record<RarityTier, number> = {
      COMMON: 0,
      PC: 0,
      RARE: 0,
      SUPER_RARE: 0,
      ULTRA_RARE: 0,
      LEGENDARY: 0,
    };
    expect(() => drawRarity(empty, () => 0.5)).toThrow(/sum to zero/);
  });

  it('roughly follows the weights over many seeded draws', () => {
    const counts = new Map<RarityTier, number>();
    const random = createRandom(hashSeed('starter-folio:distribution'));
    for (let i = 0; i < 20_000; i += 1) {
      const tier = drawRarity(STARTER.weights, random);
      counts.set(tier, (counts.get(tier) ?? 0) + 1);
    }
    const fraction = (tier: RarityTier) => (counts.get(tier) ?? 0) / 20_000;
    // Expected: COMMON 0.70, PC 0.20, RARE 0.08. Bounds are loose on purpose:
    // they guard against a broken draw, not sampling noise.
    expect(fraction('COMMON')).toBeGreaterThan(0.65);
    expect(fraction('COMMON')).toBeLessThan(0.75);
    expect(fraction('PC')).toBeGreaterThan(0.16);
    expect(fraction('PC')).toBeLessThan(0.24);
    expect(fraction('LEGENDARY')).toBeLessThan(0.002);
  });
});

describe('tierProbability', () => {
  it('reports exact per-card percentages', () => {
    expect(tierProbability(STARTER, 'COMMON')).toBe(70);
    expect(tierProbability(STARTER, 'LEGENDARY')).toBeCloseTo(0.02, 10);
  });

  it('sums to 100 across all tiers', () => {
    for (const pack of PACKS) {
      const total = (Object.keys(pack.weights) as RarityTier[]).reduce(
        (sum, tier) => sum + tierProbability(pack, tier),
        0,
      );
      expect(total).toBeCloseTo(100, 8);
    }
  });

  it('returns 0 for an empty pack instead of dividing by zero', () => {
    const empty: PackDefinition = {
      ...STARTER,
      weights: {
        ...STARTER.weights,
        COMMON: 0,
        PC: 0,
        RARE: 0,
        SUPER_RARE: 0,
        ULTRA_RARE: 0,
        LEGENDARY: 0,
      },
    };
    expect(tierProbability(empty, 'COMMON')).toBe(0);
  });
});

describe('packOddsForTier', () => {
  it('computes at-least-one odds over the pack size', () => {
    // Starter COMMON: 1 - 0.3^5.
    expect(packOddsForTier(STARTER, 'COMMON')).toBeCloseTo(99.757, 3);
  });

  it('scales with pack size: more cards can only help', () => {
    const small: PackDefinition = { ...STARTER, cardCount: 1 };
    const large: PackDefinition = { ...STARTER, cardCount: 10 };
    expect(packOddsForTier(large, 'RARE')).toBeGreaterThan(packOddsForTier(small, 'RARE'));
  });

  it('reports 0 for a tier the pack cannot roll', () => {
    const noLegendary: PackDefinition = {
      ...STARTER,
      weights: { ...STARTER.weights, LEGENDARY: 0 },
    };
    expect(packOddsForTier(noLegendary, 'LEGENDARY')).toBe(0);
  });
});

describe('rollPackRarities', () => {
  it('rolls exactly cardCount rarities', () => {
    expect(rollPackRarities(STARTER, createRandom(1))).toHaveLength(STARTER.cardCount);
  });

  it('is reproducible from the same seed', () => {
    const first = rollPackRarities(STARTER, createRandom(hashSeed('pack:xyz')));
    const second = rollPackRarities(STARTER, createRandom(hashSeed('pack:xyz')));
    expect(first).toEqual(second);
  });
});

describe('highestRarity', () => {
  it('picks the rarest tier in the set', () => {
    expect(highestRarity(['COMMON', 'RARE', 'PC'])).toBe('RARE');
    expect(highestRarity(['LEGENDARY', 'COMMON'])).toBe('LEGENDARY');
  });

  it('defaults to COMMON for an empty set', () => {
    expect(highestRarity([])).toBe('COMMON');
  });
});

// ---------------------------------------------------------------------------
// Official drop rates & the free booster
// ---------------------------------------------------------------------------

describe('OFFICIAL_DROP_WEIGHTS', () => {
  it('publishes the official percentages totalling 100', () => {
    expect(OFFICIAL_DROP_WEIGHTS).toEqual({
      COMMON: 71.799,
      PC: 18.78,
      RARE: 6.51,
      SUPER_RARE: 2.41,
      ULTRA_RARE: 0.44,
      LEGENDARY: 0.061,
    });
    expect(totalWeight(OFFICIAL_DROP_WEIGHTS)).toBeCloseTo(100, 10);
  });

  it('hits exact cumulative boundaries with stubbed rolls', () => {
    // Cumulative edges (percent of 100): 71.799 / 90.579 / 97.089 /
    // 99.499 / 99.939 / 100.
    // Interior points only: exact edges are binary-float ambiguous.
    const cases: Array<[number, RarityTier]> = [
      [0, 'COMMON'],
      [0.7, 'COMMON'],
      [0.72, 'PC'],
      [0.9, 'PC'],
      [0.91, 'RARE'],
      [0.96, 'RARE'],
      [0.975, 'SUPER_RARE'],
      [0.99, 'SUPER_RARE'],
      [0.996, 'ULTRA_RARE'],
      [0.9992, 'ULTRA_RARE'],
      [0.9997, 'LEGENDARY'],
      [0.9999, 'LEGENDARY'],
    ];
    for (const [roll, expected] of cases) {
      expect(drawRarity(OFFICIAL_DROP_WEIGHTS, () => roll)).toBe(expected);
    }
  });

  it('deals roughly the published distribution over many draws', () => {
    const counts = new Map<RarityTier, number>();
    const random = createRandom(hashSeed('official-drops'));
    const draws = 50_000;
    for (let i = 0; i < draws; i += 1) {
      const tier = drawRarity(OFFICIAL_DROP_WEIGHTS, random);
      counts.set(tier, (counts.get(tier) ?? 0) + 1);
    }
    // Broad deterministic bands guard against table corruption without
    // treating a finite random sample as an exact forecast.
    expect((counts.get('COMMON') ?? 0) / draws).toBeGreaterThan(0.7);
    expect((counts.get('COMMON') ?? 0) / draws).toBeLessThan(0.74);
    expect((counts.get('PC') ?? 0) / draws).toBeGreaterThan(0.17);
    expect((counts.get('PC') ?? 0) / draws).toBeLessThan(0.2);
    expect((counts.get('RARE') ?? 0) / draws).toBeGreaterThan(0.055);
    expect((counts.get('RARE') ?? 0) / draws).toBeLessThan(0.075);
    expect((counts.get('SUPER_RARE') ?? 0) / draws).toBeGreaterThan(0.018);
    expect((counts.get('ULTRA_RARE') ?? 0) / draws).toBeGreaterThan(0.002);
    expect((counts.get('LEGENDARY') ?? 0) / draws).toBeGreaterThan(0.0003);
    expect((counts.get('LEGENDARY') ?? 0) / draws).toBeLessThan(0.001);
  });
});

describe('rollBoosterRarities and ensureMinimumRarity', () => {
  it('rolls five slots by default', () => {
    expect(STANDARD_BOOSTER_CARD_COUNT).toBe(5);
    expect(STANDARD_BOOSTER_GUARANTEED_MINIMUM).toBe('PC');
    const rolled = rollBoosterRarities(5, createRandom(42));
    expect(rolled).toHaveLength(5);
  });

  it('leaves qualifying line-ups untouched', () => {
    const line: RarityTier[] = ['COMMON', 'PC', 'COMMON', 'COMMON', 'COMMON'];
    expect(ensureMinimumRarity(line, 'PC', () => 0.5)).toEqual(line);
  });

  it('upgrades exactly one slot when nothing qualifies', () => {
    const line: RarityTier[] = ['COMMON', 'COMMON', 'COMMON', 'COMMON', 'COMMON'];
    // random() = 0 picks slot 0.
    expect(ensureMinimumRarity(line, 'PC', () => 0)).toEqual([
      'PC',
      'COMMON',
      'COMMON',
      'COMMON',
      'COMMON',
    ]);
  });

  it('never downgrades and handles empties', () => {
    expect(ensureMinimumRarity([], 'PC', () => 0)).toEqual([]);
    const line: RarityTier[] = ['LEGENDARY', 'COMMON', 'COMMON', 'COMMON', 'COMMON'];
    expect(ensureMinimumRarity(line, 'PC', () => 0.99)).toEqual(line);
  });
});
