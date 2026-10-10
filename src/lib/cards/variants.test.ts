/**
 * lib/cards/variants.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for card variants: eligibility, the 5% full-art gate, the
 * 1-in-3,000 shiny gate, independence of the two rolls, and the shared-tag
 * rule behind trade-up inheritance.
 */

import { describe, expect, it } from 'vitest';

import type { RarityTier } from '../scoring';
import { RARITY_TIERS } from '../scoring';
import {
  FULL_ART_CHANCE,
  HOLO_BORDER_TIERS,
  hasHolographicBorder,
  hasVariant,
  isFullArtEligible,
  rollCardVariant,
  sharedCollectionTag,
  SHINY_ODDS_ONE_IN,
  STANDARD_VARIANT,
} from './variants';

describe('constants', () => {
  it('pins the spec odds', () => {
    expect(SHINY_ODDS_ONE_IN).toBe(3_000);
    expect(FULL_ART_CHANCE).toBe(0.05);
  });
});

describe('isFullArtEligible', () => {
  it('admits SR and above only', () => {
    expect(RARITY_TIERS.filter(isFullArtEligible)).toEqual([
      'SUPER_RARE',
      'ULTRA_RARE',
      'LEGENDARY',
      'LEGENDARY_PLUS',
    ]);
    for (const tier of ['COMMON', 'PC', 'RARE'] as RarityTier[]) {
      expect(isFullArtEligible(tier)).toBe(false);
    }
  });
});

describe('hasHolographicBorder', () => {
  it('holos SR and above on rarity alone', () => {
    expect(HOLO_BORDER_TIERS).toEqual(['SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY', 'LEGENDARY_PLUS']);
    for (const tier of ['SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY', 'LEGENDARY_PLUS'] as const) {
      expect(hasHolographicBorder(tier, STANDARD_VARIANT)).toBe(true);
    }
  });

  it('holos full-art and shiny cards at any tier', () => {
    for (const tier of ['COMMON', 'PC', 'RARE'] as const) {
      expect(hasHolographicBorder(tier, { isFullArt: true, isShiny: false })).toBe(true);
      expect(hasHolographicBorder(tier, { isFullArt: false, isShiny: true })).toBe(true);
      expect(hasHolographicBorder(tier, { isFullArt: true, isShiny: true })).toBe(true);
    }
  });

  it('omits the wrapper for standard low-tier printings', () => {
    for (const tier of ['COMMON', 'PC', 'RARE'] as const) {
      expect(hasHolographicBorder(tier, STANDARD_VARIANT)).toBe(false);
    }
  });
});

describe('rollCardVariant', () => {
  it('never rolls full art for ineligible tiers, however lucky the stream', () => {
    // A stream of zeros would trigger every gate it reaches.
    let calls = 0;
    const alwaysZero = (): number => {
      calls += 1;
      return 0;
    };
    for (const tier of ['COMMON', 'PC', 'RARE'] as RarityTier[]) {
      expect(rollCardVariant(tier, alwaysZero)).toEqual({ isFullArt: false, isShiny: true });
    }
    expect(calls).toBeGreaterThan(0);
  });

  it('rolls full art on an eligible tier when the gate hits', () => {
    const sequence = [0.04, 0.5]; // under 5%, then no shiny
    let i = 0;
    const result = rollCardVariant('SUPER_RARE', () => sequence[i++] ?? 0.5);
    expect(result).toEqual({ isFullArt: true, isShiny: false });
  });

  it('gives every card - even a Legendary - exactly the global shiny gate', () => {
    // First draw (full-art gate) misses, second (shiny) hits 1/3000 exactly.
    const result = rollCardVariant(
      'LEGENDARY',
      (() => {
        const draws = [0.5, 1 / 3_000 - Number.EPSILON];
        let i = 0;
        return () => draws[i++] ?? 0.5;
      })(),
    );
    expect(result.isShiny).toBe(true);
  });

  it('keeps the two rolls independent: a card can be both', () => {
    const result = rollCardVariant('ULTRA_RARE', () => 0);
    expect(result).toEqual({ isFullArt: true, isShiny: true });
    expect(hasVariant(result)).toBe(true);
    expect(hasVariant(STANDARD_VARIANT)).toBe(false);
  });
});

describe('variant drop rates', () => {
  it('lands full art near 5% over eligible pulls', () => {
    let seed = 12345;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const trials = 20_000;
    let fullArt = 0;
    for (let i = 0; i < trials; i += 1) {
      if (rollCardVariant('SUPER_RARE', random).isFullArt) fullArt += 1;
    }
    const rate = fullArt / trials;
    expect(rate).toBeGreaterThan(0.04);
    expect(rate).toBeLessThan(0.06);
  });

  it('lands shiny near 1/3000 over mixed pulls', () => {
    let seed = 98765;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const trials = 60_000;
    let shiny = 0;
    for (let i = 0; i < trials; i += 1) {
      if (rollCardVariant('COMMON', random).isShiny) shiny += 1;
    }
    // Expect ~20; accept wide bounds - the pin is the mechanism, not luck.
    expect(shiny).toBeGreaterThan(5);
    expect(shiny).toBeLessThan(40);
  });
});

describe('sharedCollectionTag', () => {
  it('returns the common tag in first-list display form', () => {
    expect(
      sharedCollectionTag([['Space Exploration', 'Physics'], ['physics', 'rockets'], ['PHYSICS ']]),
    ).toBe('Physics');
  });

  it('returns null without a universal tag or on empty input', () => {
    expect(sharedCollectionTag([['a'], ['b']])).toBeNull();
    expect(sharedCollectionTag([])).toBeNull();
    expect(sharedCollectionTag([[]])).toBeNull();
    expect(sharedCollectionTag([[''], ['']])).toBeNull();
  });
});
