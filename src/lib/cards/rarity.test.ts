/**
 * lib/cards/rarity.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the English-traffic-calibrated pageview-to-rarity ladder.
 *
 * Every boundary is tested from both sides: thresholds are inclusive on the
 * way up (1,000 views is already PC, 500,000 already Legendary). Hostile
 * input must degrade to Common, never to rarity. A final block pins the
 * calibration itself: ordinarily-viewed articles land in the lower tiers,
 * so a future re-tune that re-inflates the top must update these numbers
 * deliberately, not by accident.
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
  ])('maps %i monthly pageviews to %s', (views, expected) => {
    expect(rarityForPageviews(views).rarity).toBe(expected);
  });

  it('reports the threshold that was actually crossed', () => {
    expect(rarityForPageviews(95_000)).toEqual({ rarity: 'SUPER_RARE', threshold: 50_000 });
    expect(rarityForPageviews(0)).toEqual({ rarity: 'COMMON', threshold: 0 });
  });

  it('treats missing or hostile input as zero views', () => {
    expect(rarityForPageviews(NaN).rarity).toBe('COMMON');
    expect(rarityForPageviews(-100).rarity).toBe('COMMON');
    expect(rarityForPageviews(Infinity).rarity).toBe('COMMON');
  });

  it('caps the ladder at LEGENDARY for every view count', () => {
    for (const views of [0, 999, 1_000, 49_999, 150_000, 499_999, 500_000, 1e9]) {
      expect(SPEC_RARITY_ORDER).toContain(rarityForPageviews(views).rarity);
    }
    expect(SPEC_RARITY_ORDER.at(-1)).toBe('LEGENDARY');
  });

  it('lands ordinarily-viewed articles in the lower tiers', () => {
    // Measured 30-day views, en.wikipedia, 11 Sep - 10 Oct 2026: niche but
    // playable catalogue articles must not mint Ultra Rare or Legendary.
    expect(rarityForPageviews(800).rarity).toBe('COMMON');
    expect(rarityForPageviews(5_000).rarity).toBe('PC');
    expect(rarityForPageviews(13_198).rarity).toBe('RARE'); // Bessie Coleman
    expect(rarityForPageviews(16_164).rarity).toBe('RARE'); // Ruby (programming language)
    expect(rarityForPageviews(29_917).rarity).toBe('RARE'); // Evolution
    expect(rarityForPageviews(44_115).rarity).toBe('RARE'); // Jazz
    expect(rarityForPageviews(49_131).rarity).toBe('RARE'); // DNA
    // Mid catalogue staples sit Super Rare, not Legendary.
    expect(rarityForPageviews(94_666).rarity).toBe('SUPER_RARE'); // catalogue median
    expect(rarityForPageviews(144_584).rarity).toBe('SUPER_RARE'); // Mona Lisa
    // Only mega-traffic reaches the top: Ultra Rare, then Legendary.
    expect(rarityForPageviews(271_340).rarity).toBe('ULTRA_RARE'); // France
    expect(rarityForPageviews(595_999).rarity).toBe('LEGENDARY'); // Taylor Swift
    expect(rarityForPageviews(1_499_174).rarity).toBe('LEGENDARY'); // United States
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
    expect(COMMON_CEILING).toBe(1_000);
    expect(LEGENDARY_FLOOR).toBe(500_000);
  });
});
