/**
 * lib/packs.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for pack definitions and the seeded draw.
 *
 * The property under test is determinism: the same seed must always produce
 * the same opening, because that is what stops a reveal endpoint being
 * re-rolled by refreshing the page. Distribution tests use fixed seeds, so
 * they are stable — no flaky randomness here.
 */

import { describe, expect, it } from 'vitest';

import {
  createRandom,
  drawRarity,
  getPack,
  hashSeed,
  highestRarity,
  packOddsForTier,
  PACKS,
  rollPackRarities,
  tierProbability,
  totalWeight,
  type PackDefinition,
} from './packs';
import type { RarityTier } from './scoring';

const STARTER = getPack('starter-folio');

const ALL_COMMON: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 0,
  RARE: 0,
  SUPER_RARE: 0,
  ULTRA_RARE: 0,
  LEGENDARY: 0,
  LEGENDARY_PLUS: 0,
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
      LEGENDARY_PLUS: 0,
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
