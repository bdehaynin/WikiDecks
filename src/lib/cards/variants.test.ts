import { describe, expect, it, vi } from 'vitest';
import { RARITY_TIERS } from '../scoring';
import {
  hasHolographicBorder,
  hasVariant,
  rollCardVariant,
  sharedCollectionTag,
  SHINY_ODDS_ONE_IN,
  STANDARD_VARIANT,
} from './variants';

describe('retired Full Art and retained shiny printing', () => {
  it('never grants Full Art at any rarity, including the luckiest draw', () => {
    for (const tier of RARITY_TIERS) {
      const random = vi.fn(() => 0);
      expect(rollCardVariant(tier, random)).toEqual({ isFullArt: false, isShiny: true });
      expect(random).toHaveBeenCalledOnce();
      expect(rollCardVariant(tier, () => 0.5)).toEqual(STANDARD_VARIANT);
    }
  });
  it('preserves the exact one-in-3000 shiny gate for all rarities', () => {
    expect(SHINY_ODDS_ONE_IN).toBe(3000);
    for (const tier of RARITY_TIERS) {
      expect(rollCardVariant(tier, () => 1 / 3000 - Number.EPSILON).isShiny).toBe(true);
      expect(rollCardVariant(tier, () => 1 / 3000).isShiny).toBe(false);
    }
  });
  it('ignores legacy Full Art for treatment and low-rarity border decoration', () => {
    expect(hasVariant({ isFullArt: true, isShiny: false })).toBe(false);
    for (const tier of ['COMMON', 'PC', 'RARE'] as const) {
      expect(hasHolographicBorder(tier, { isFullArt: true, isShiny: false })).toBe(false);
      expect(hasHolographicBorder(tier, { isFullArt: true, isShiny: true })).toBe(true);
    }
    for (const tier of ['SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'] as const)
      expect(hasHolographicBorder(tier, STANDARD_VARIANT)).toBe(true);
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
