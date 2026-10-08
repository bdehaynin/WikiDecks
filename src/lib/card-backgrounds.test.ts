/**
 * lib/card-backgrounds.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the rarity-to-background mapping: all seven tiers resolve
 * to distinct PNG URLs under the served directory.
 */

import { describe, expect, it } from 'vitest';

import { RARITY_TIERS } from './scoring';
import { CARD_BACKGROUNDS, cardBackgroundUrl } from './card-backgrounds';

describe('CARD_BACKGROUNDS', () => {
  it('maps every tier to its spec PNG', () => {
    expect(CARD_BACKGROUNDS).toEqual({
      COMMON: '/card-backgrounds/common.png',
      PC: '/card-backgrounds/uncommon.png',
      RARE: '/card-backgrounds/rare.png',
      SUPER_RARE: '/card-backgrounds/super_rare.png',
      ULTRA_RARE: '/card-backgrounds/ultra_rare.png',
      LEGENDARY: '/card-backgrounds/legendary.png',
      LEGENDARY_PLUS: '/card-backgrounds/legendary_plus.png',
    });
  });

  it('covers the whole ladder with distinct assets', () => {
    const urls = RARITY_TIERS.map((tier) => cardBackgroundUrl(tier));
    expect(new Set(urls).size).toBe(RARITY_TIERS.length);
    for (const url of urls) {
      expect(url.startsWith('/card-backgrounds/')).toBe(true);
      expect(url.endsWith('.png')).toBe(true);
    }
  });

  it('falls back to Common for unknown input', () => {
    expect(cardBackgroundUrl('BOGUS' as never)).toBe('/card-backgrounds/common.png');
  });
});
