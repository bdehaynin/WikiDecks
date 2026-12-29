import { describe, expect, it } from 'vitest';

import { pityText } from './themed-packs-panel';

describe('themed pack shop lines', () => {
  it('counts down to the Super Rare safety net', () => {
    expect(pityText(0, 20)).toBe('Super Rare guaranteed within 20 packs.');
    expect(pityText(17, 20)).toBe('Super Rare guaranteed within 3 packs.');
    expect(pityText(19, 20)).toBe('Your next pack has a Super Rare for sure.');
    expect(pityText(25, 20)).toBe('Your next pack has a Super Rare for sure.');
  });
});
