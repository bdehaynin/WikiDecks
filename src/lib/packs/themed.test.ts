/**
 * lib/packs/themed.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for themed loot tables: category matching and
 * pool filtering.
 */

import { describe, expect, it } from 'vitest';

import {
  CORE_THEMED_PACKS,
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
    expect(THEMED_PACK_COST).toBe(50);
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
