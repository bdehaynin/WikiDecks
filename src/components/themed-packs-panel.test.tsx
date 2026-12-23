import { describe, expect, it } from 'vitest';

import { formatShopWindow, pityText } from './themed-packs-panel';

const NOW = Date.parse('2026-12-20T12:00:00Z');

describe('themed pack shop lines', () => {
  it('says when the theme leaves and roughly when it comes back', () => {
    expect(formatShopWindow('2026-12-28T00:00:00Z', '2027-02-22T00:00:00Z', NOW)).toBe(
      'Leaves in 8 days, back in about 2 months.',
    );
    expect(formatShopWindow('2026-12-21T00:00:00Z', null, NOW)).toBe('Leaves in 12h.');
    expect(formatShopWindow('2026-12-20T12:30:00Z', null, NOW)).toBe('Leaves within the hour.');
    expect(formatShopWindow('2026-12-28T00:00:00Z', '2027-01-18T00:00:00Z', NOW)).toBe(
      'Leaves in 8 days, back in about 4 weeks.',
    );
  });

  it('counts down to the Super Rare safety net', () => {
    expect(pityText(0, 20)).toBe('Super Rare guaranteed within 20 packs.');
    expect(pityText(17, 20)).toBe('Super Rare guaranteed within 3 packs.');
    expect(pityText(19, 20)).toBe('Your next pack has a Super Rare for sure.');
    expect(pityText(25, 20)).toBe('Your next pack has a Super Rare for sure.');
  });
});
