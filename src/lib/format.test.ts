/**
 * lib/format.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for presentation helpers. The bid timestamp is hand-rolled
 * English (fixed month table) so every environment renders the identical
 * string the history table pins.
 */

import { describe, expect, it } from 'vitest';

import {
  chatDay,
  nextUtcDay,
  formatClock,
  formatDayShort,
  formatProgressPercent,
  formatBidTime,
  formatCount,
  formatCountdownShort,
  formatNumber,
  formatPlace,
  formatWikicoins,
} from './format';

describe('formatNumber', () => {
  it('groups thousands', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
  });
});

describe('formatWikicoins', () => {
  it('uses the singular only for exactly one', () => {
    expect(formatWikicoins(1)).toBe('1 WikiCoin');
    expect(formatWikicoins(0)).toBe('0 WikiCoins');
    expect(formatWikicoins(1234)).toBe('1,234 WikiCoins');
  });
});

describe('formatCountdownShort', () => {
  it('renders compact M:SS badges', () => {
    expect(formatCountdownShort(510_000)).toBe('8:30');
    expect(formatCountdownShort(7_000)).toBe('0:07');
    expect(formatCountdownShort(0)).toBe('0:00');
    expect(formatCountdownShort(-5_000)).toBe('0:00');
  });
});

describe('formatBidTime', () => {
  it('renders UTC stamps as English short dates', () => {
    expect(formatBidTime(new Date(2026, 9, 9, 21, 31).toISOString())).toBe('Oct 9, 9:31 PM');
    expect(formatBidTime(new Date(2026, 0, 2, 3, 4))).toBe('Jan 2, 3:04 AM');
  });

  it('degrades garbage to an em dash', () => {
    expect(formatBidTime('not-a-date')).toBe('-');
  });
});

describe('formatCount', () => {
  it('uses the singular only for exactly one', () => {
    expect(formatCount(1, 'card')).toBe('1 card');
    expect(formatCount(0, 'card')).toBe('0 cards');
    expect(formatCount(1200, 'unique card')).toBe('1,200 unique cards');
    expect(formatCount(2, 'copy', 'copies')).toBe('2 copies');
  });
});

describe('formatPlace', () => {
  it('says a place the way people do', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 102, 111].map(formatPlace)).toEqual(
      '1st 2nd 3rd 4th 11th 12th 13th 21st 102nd 111th'.split(' '),
    );
  });
});

describe('formatProgressPercent', () => {
  it('never shows a started set at 0%', () => {
    expect(formatProgressPercent(1, 0)).toBe('<1%');
    expect(formatProgressPercent(0, 0)).toBe('0%');
    expect(formatProgressPercent(13, 50)).toBe('50%');
    expect(formatProgressPercent(26, 100)).toBe('100%');
  });
});

describe('chat times', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5);

  it('writes the clock in English whatever the device', () => {
    expect(formatClock(at(3, 17))).toMatch(/^5:05\sPM$/);
  });

  it('prints the day once, above its first message', () => {
    expect(chatDay(at(3, 9))).toBe('Dec 3, 2026');
    expect(chatDay(at(3, 17), at(3, 9))).toBeNull();
    expect(chatDay(at(4, 0), at(3, 23))).toBe('Dec 4, 2026');
  });
});

describe('formatDayShort', () => {
  const now = new Date(2026, 11, 24);
  it('leaves out this year and names any other', () => {
    expect(formatDayShort(new Date(2026, 11, 23), now)).toBe('Dec 23');
    expect(formatDayShort(new Date(2025, 0, 5), now)).toBe('Jan 5, 2025');
  });
});

describe('nextUtcDay', () => {
  it('is the coming midnight UTC, across a year end too', () => {
    expect(nextUtcDay(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
    expect(nextUtcDay(new Date('2026-12-27T00:00:00Z')).toISOString()).toBe(
      '2026-12-28T00:00:00.000Z',
    );
  });
});
