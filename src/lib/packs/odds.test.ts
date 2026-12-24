import { expect, it } from 'vitest';

import { rarityOddsLine } from './odds';

it('says how often the rare tiers turn up, and nothing for the others', () => {
  expect(rarityOddsLine('RARE')).toBeNull();
  expect(rarityOddsLine('SUPER_RARE')).toBe('Found in 1 of 9 packs');
  expect(rarityOddsLine('ULTRA_RARE')).toBe('Found in 1 of 46 packs');
  expect(rarityOddsLine('LEGENDARY')).toBe('Found in 1 of 328 packs');
});
