import { describe, expect, it } from 'vitest';

import { houseLotExpiry, houseLotRarities, houseOpeningPrice, utcDayStart } from './house';

describe('house lot rules', () => {
  it('lists three tiers on weekdays and adds an Ultra Rare on Sundays', () => {
    expect(houseLotRarities(new Date('2026-12-15T00:00:30Z'))).toEqual([
      'PC',
      'RARE',
      'SUPER_RARE',
    ]);
    expect(houseLotRarities(new Date('2026-12-20T00:00:30Z'))).toEqual([
      'PC',
      'RARE',
      'SUPER_RARE',
      'ULTRA_RARE',
    ]);
  });

  it('never prices Common or Legendary lots', () => {
    expect(houseOpeningPrice('COMMON')).toBeNull();
    expect(houseOpeningPrice('LEGENDARY')).toBeNull();
    expect(houseOpeningPrice('RARE')).toBe(50);
  });

  it('closes lots at 23:30 UTC the same day, or the next day when listed late', () => {
    expect(houseLotExpiry(new Date('2026-12-15T00:00:30Z')).toISOString()).toBe(
      '2026-12-15T23:30:00.000Z',
    );
    expect(houseLotExpiry(new Date('2026-12-15T23:00:00Z')).toISOString()).toBe(
      '2026-12-16T23:30:00.000Z',
    );
    expect(utcDayStart(new Date('2026-12-15T13:45:00Z')).toISOString()).toBe(
      '2026-12-15T00:00:00.000Z',
    );
  });
});
