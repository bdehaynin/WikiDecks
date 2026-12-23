/**
 * lib/card-backgrounds.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the rarity-to-background mapping: all six rarities resolve
 * to distinct URLs under the served directory.
 */

import { describe, expect, it } from 'vitest';

import { RARITY_TIERS } from './scoring';
import { CARD_BACKGROUNDS, cardBackgroundUrl } from './card-backgrounds';

describe('CARD_BACKGROUNDS', () => {
  it('maps every tier to its texture', () => {
    expect(CARD_BACKGROUNDS).toEqual({
      COMMON: '/card-backgrounds/common.826ca034.webp',
      PC: '/card-backgrounds/uncommon.7f18af13.webp',
      RARE: '/card-backgrounds/rare.ec9b32ea.webp',
      SUPER_RARE: '/card-backgrounds/super_rare.55f83bbf.webp',
      ULTRA_RARE: '/card-backgrounds/ultra_rare.223bdf39.webp',
      LEGENDARY: '/card-backgrounds/legendary.6e892e95.webp',
    });
  });

  it('covers the whole ladder with distinct assets', () => {
    const urls = RARITY_TIERS.map((tier) => cardBackgroundUrl(tier));
    expect(new Set(urls).size).toBe(RARITY_TIERS.length);
    for (const url of urls) {
      expect(url.startsWith('/card-backgrounds/')).toBe(true);
      expect(url.endsWith('.webp')).toBe(true);
    }
  });

  it('falls back to Common for unknown input', () => {
    expect(cardBackgroundUrl('BOGUS' as never)).toBe('/card-backgrounds/common.826ca034.webp');
  });
});
