/**
 * lib/cards/rarity.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the WikiMasters pageview-to-rarity ladder.
 *
 * Every boundary is tested from both sides: thresholds are inclusive on the
 * way up (50 views is already PC, 20,000 already Legendary). Hostile input
 * must degrade to Common, never to rarity.
 */

import { describe, expect, it } from 'vitest';

import {
  COMMON_CEILING,
  LEGENDARY_FLOOR,
  rarityForPageviews,
  SPEC_RARITY_ORDER,
  SPEC_RARITY_THRESHOLDS,
} from './rarity';

describe('rarityForPageviews', () => {
  it.each([
    // [pageviews, expected tier] - every boundary, both sides.
    [0, 'COMMON'],
    [49, 'COMMON'],
    [50, 'PC'],
    [249, 'PC'],
    [250, 'RARE'],
    [999, 'RARE'],
    [1_000, 'SUPER_RARE'],
    [4_999, 'SUPER_RARE'],
    [5_000, 'ULTRA_RARE'],
    [19_999, 'ULTRA_RARE'],
    [20_000, 'LEGENDARY'],
    [50_000_000, 'LEGENDARY'],
  ])('maps %i monthly pageviews to %s', (views, expected) => {
    expect(rarityForPageviews(views).rarity).toBe(expected);
  });

  it('reports the threshold that was actually crossed', () => {
    expect(rarityForPageviews(12_400)).toEqual({ rarity: 'ULTRA_RARE', threshold: 5_000 });
    expect(rarityForPageviews(0)).toEqual({ rarity: 'COMMON', threshold: 0 });
  });

  it('treats missing or hostile input as zero views', () => {
    expect(rarityForPageviews(NaN).rarity).toBe('COMMON');
    expect(rarityForPageviews(-100).rarity).toBe('COMMON');
    expect(rarityForPageviews(Infinity).rarity).toBe('COMMON');
  });

  it('caps the ladder at LEGENDARY for every view count', () => {
    for (const views of [0, 49, 50, 999, 5_000, 19_999, 20_000, 1e9]) {
      expect(SPEC_RARITY_ORDER).toContain(rarityForPageviews(views).rarity);
    }
    expect(SPEC_RARITY_ORDER.at(-1)).toBe('LEGENDARY');
  });
});

describe('ladder constants', () => {
  it('orders the six spec tiers from most to least common', () => {
    expect([...SPEC_RARITY_ORDER]).toEqual([
      'COMMON',
      'PC',
      'RARE',
      'SUPER_RARE',
      'ULTRA_RARE',
      'LEGENDARY',
    ]);
  });

  it('keeps thresholds sorted rarest-first with matching floors', () => {
    const floors = SPEC_RARITY_THRESHOLDS.map((entry) => entry.minPageviews);
    expect([...floors].sort((a, b) => b - a)).toEqual(floors);
    expect(COMMON_CEILING).toBe(50);
    expect(LEGENDARY_FLOOR).toBe(20_000);
  });
});
