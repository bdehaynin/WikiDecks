import { expect, it } from 'vitest';

import type { RarityTier } from './scoring';
import { surpriseRarity, SURPRISE_WEIGHTS } from './random-card';

it('draws every rarity as often as its weight, and mostly well-read articles', () => {
  const drawn: Partial<Record<RarityTier, number>> = {};
  for (let i = 0; i < 1_000; i++) {
    const rarity = surpriseRarity(i / 1_000);
    drawn[rarity] = (drawn[rarity] ?? 0) + 1;
  }
  for (const [rarity, weight] of Object.entries(SURPRISE_WEIGHTS))
    expect(drawn[rarity as RarityTier]).toBe(weight * 10);
  const wellRead = (['LEGENDARY', 'ULTRA_RARE', 'SUPER_RARE'] as const).map((r) => drawn[r] ?? 0);
  expect(wellRead.reduce((sum, n) => sum + n)).toBeGreaterThan(500);
  expect(surpriseRarity(0.999999)).toBe('COMMON');
});
