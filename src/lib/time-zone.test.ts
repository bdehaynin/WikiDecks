import { describe, expect, it } from 'vitest';

import { localHour, validTimeZone } from './time-zone';

describe('validTimeZone', () => {
  it('keeps real zone names and drops anything else', () => {
    expect(validTimeZone('Asia/Tokyo')).toBe('Asia/Tokyo');
    expect(validTimeZone('Mars/Olympus')).toBeNull();
    expect(validTimeZone('')).toBeNull();
    expect(validTimeZone(42)).toBeNull();
    expect(validTimeZone('A'.repeat(65))).toBeNull();
  });
});

describe('localHour', () => {
  it('reads the hour on the local clock', () => {
    expect(localHour(new Date('2026-12-17T20:00:00Z'), 'Asia/Tokyo')).toBe(5);
    expect(localHour(new Date('2026-12-17T00:30:00Z'), 'UTC')).toBe(0);
    expect(localHour(new Date('2026-12-17T20:00:00Z'), null)).toBeNull();
    expect(localHour(new Date('2026-12-17T20:00:00Z'), 'Nowhere/Land')).toBeNull();
  });
});
