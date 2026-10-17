/**
 * lib/packs/generation.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for booster-pack generation: 5 cards, ascending reveal order,
 * guaranteed floors and seed determinism.
 */

import { describe, expect, it } from 'vitest';

import type { RarityTier } from '../scoring';
import { rarityRank } from '../scoring';
import { createRandom, hashSeed, OFFICIAL_DROP_WEIGHTS } from './index';
import {
  finalizePackLineup,
  generatePackRarities,
  isAscending,
  PACK_CARD_COUNT,
  sortPackContents,
} from './generation';

describe('PACK_CARD_COUNT', () => {
  it('deals five cards per pack', () => {
    expect(PACK_CARD_COUNT).toBe(5);
    expect(generatePackRarities({ seed: 'fixed-seed' }).rarities).toHaveLength(5);
  });
});

describe('sortPackContents', () => {
  it('orders cards ascending by tier, C first and L last', () => {
    const { cards, tiers } = sortPackContents(
      ['ur', 'c', 'l', 'r', 'pc'],
      ['ULTRA_RARE', 'COMMON', 'LEGENDARY', 'RARE', 'PC'],
    );
    expect(tiers).toEqual(['COMMON', 'PC', 'RARE', 'ULTRA_RARE', 'LEGENDARY']);
    expect(cards).toEqual(['c', 'pc', 'r', 'ur', 'l']);
  });

  it('is stable within a tier', () => {
    const { cards } = sortPackContents(['a', 'b', 'c'], ['RARE', 'RARE', 'COMMON']);
    expect(cards).toEqual(['c', 'a', 'b']);
  });

  it('never mutates its inputs', () => {
    const cards = ['x', 'y'];
    const tiers: RarityTier[] = ['LEGENDARY', 'COMMON'];
    sortPackContents(cards, tiers);
    expect(cards).toEqual(['x', 'y']);
    expect(tiers).toEqual(['LEGENDARY', 'COMMON']);
  });
});

describe('generatePackRarities', () => {
  it('is deterministic per seed', () => {
    const first = generatePackRarities({ seed: 'seed-1234' });
    const second = generatePackRarities({ seed: 'seed-1234' });
    expect(second.rarities).toEqual(first.rarities);
    expect(second.requested).toEqual(first.requested);
  });

  it('reveals ascending on every seed', () => {
    for (const seed of ['a', 'pack-1', 'pro-daily-xyz', 'zzz-999']) {
      const pack = generatePackRarities({ seed });
      expect(isAscending(pack.rarities)).toBe(true);
      expect(pack.rarities).toHaveLength(PACK_CARD_COUNT);
    }
  });

  it('guarantees at least one slot at the floor or better', () => {
    for (let i = 0; i < 25; i += 1) {
      const pack = generatePackRarities({ seed: `floor-${i}`, guarantee: 'RARE' });
      expect(pack.rarities.some((tier) => rarityRank(tier) >= rarityRank('RARE'))).toBe(true);
    }
  });

  it('keeps the audit record in draw order while the reveal is sorted', () => {
    const pack = generatePackRarities({ seed: 'audit-1', weights: OFFICIAL_DROP_WEIGHTS });
    expect(pack.requested).toHaveLength(PACK_CARD_COUNT);
    expect([...pack.requested].sort()).toEqual([...pack.rarities].sort());
  });

  it('deals an empty line-up for a zero count', () => {
    expect(generatePackRarities({ seed: 'zero', count: 0 }).rarities).toEqual([]);
  });
});

describe('finalizePackLineup', () => {
  it('rolls one variant per card and keeps every array aligned', () => {
    const random = createRandom(hashSeed('finalize-1'));
    const tiers: RarityTier[] = ['LEGENDARY', 'COMMON', 'RARE', 'PC', 'COMMON'];
    const final = finalizePackLineup(['a', 'b', 'c', 'd', 'e'], tiers, random);
    expect(final.cards).toHaveLength(5);
    expect(final.tiers).toHaveLength(5);
    expect(final.variants).toHaveLength(5);
    expect(final.variants.every((variant) => !variant.isFullArt)).toBe(true);
    expect(isAscending(final.tiers)).toBe(true);
    // The Common cards kept their relative order through the sort.
    expect(final.cards.slice(0, 2)).toEqual(['b', 'e']);
  });

  it('reproduces the same lineup - variants included - from one stream', () => {
    const tiers: RarityTier[] = ['RARE', 'COMMON', 'LEGENDARY', 'PC', 'SUPER_RARE'];
    const run = () => finalizePackLineup([0, 1, 2, 3, 4], tiers, createRandom(hashSeed('same')));
    expect(run()).toEqual(run());
  });
});
