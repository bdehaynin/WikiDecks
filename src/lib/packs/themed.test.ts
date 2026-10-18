/**
 * lib/packs/themed.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for themed loot tables: category matching, pool
 * filtering, and ascending distinct dealing.
 */

import { describe, expect, it } from 'vitest';

import { createRandom, hashSeed } from './index';
import {
  CORE_THEMED_PACKS,
  dealThemeIndexes,
  FEATURED_THEMED_PACKS,
  filterThemePool,
  getThemedPack,
  matchesTheme,
  normaliseCategory,
  THEMED_PACK_CARD_COUNT,
  THEMED_PACK_COST,
  THEMED_PACKS,
} from './themed';

describe('themed catalogue', () => {
  it('prices every theme at the premium and deals five', () => {
    expect(THEMED_PACKS.length).toBeGreaterThan(0);
    for (const pack of THEMED_PACKS) {
      expect(pack.cost).toBe(THEMED_PACK_COST);
      expect(pack.cardCount).toBe(THEMED_PACK_CARD_COUNT);
    }
    expect(THEMED_PACK_COST).toBeGreaterThan(750); // above the random 5-card Frontier
  });

  it('resolves slugs and rejects unknown ones', () => {
    expect(getThemedPack('science-technology')?.name).toBe('Science & Technology');
    expect(getThemedPack('nope')).toBeNull();
  });

  it('ships eight permanent packs with no rotating spotlight pool', () => {
    expect(CORE_THEMED_PACKS).toHaveLength(8);
    expect(CORE_THEMED_PACKS.every((pack) => pack.kind === 'core')).toBe(true);
    expect(FEATURED_THEMED_PACKS).toHaveLength(0);
    expect(THEMED_PACKS).toHaveLength(8);
  });
});

describe('matchesTheme', () => {
  const theme = { categories: ['Space exploration', 'Astronomy'] };

  it('matches any listed category, case-insensitively', () => {
    expect(matchesTheme(['Space Exploration'], theme)).toBe(true);
    expect(matchesTheme(['  astronomy  '], theme)).toBe(true);
  });

  it('rejects near-misses and empty lists', () => {
    expect(matchesTheme(['Space exploration history'], theme)).toBe(false);
    expect(matchesTheme(['Space'], theme)).toBe(false);
    expect(matchesTheme([], theme)).toBe(false);
  });

  it('normalises consistently', () => {
    expect(normaliseCategory('  Quantum Mechanics ')).toBe('quantum mechanics');
  });
});

describe('filterThemePool', () => {
  it('keeps only cards carrying a theme category', () => {
    const pool = [
      { id: 'a', categories: ['Cheeses', 'France'] },
      { id: 'b', categories: ['Physics'] },
      { id: 'c', categories: ['cheeses'] },
    ];
    expect(filterThemePool(pool, { categories: ['Cheeses'] }).map((card) => card.id)).toEqual([
      'a',
      'c',
    ]);
  });
});

describe('dealThemeIndexes', () => {
  const tiers = ['COMMON', 'LEGENDARY', 'RARE', 'PC', 'ULTRA_RARE'] as const;

  it('deals distinct ascending indexes', () => {
    const random = createRandom(hashSeed('theme-seed'));
    const dealt = dealThemeIndexes(5, 5, (i) => tiers[i]!, random);
    expect([...new Set(dealt)]).toHaveLength(5);
    const ranks = dealt.map((i) =>
      ['COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'].indexOf(tiers[i]!),
    );
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
  });

  it('recycles rather than failing on tiny pools', () => {
    const random = createRandom(hashSeed('tiny'));
    expect(dealThemeIndexes(2, 5, () => 'COMMON', random)).toHaveLength(5);
  });

  it('deals nothing for empty pools or zero counts', () => {
    const random = createRandom(hashSeed('empty'));
    expect(dealThemeIndexes(0, 5, () => 'COMMON', random)).toEqual([]);
    expect(dealThemeIndexes(9, 0, () => 'COMMON', random)).toEqual([]);
  });
});
