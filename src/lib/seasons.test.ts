import { describe, expect, it } from 'vitest';

import { activeSeason, isWithinDateWindow, SEASONS } from './seasons';

const holidays = { start: { month: 12, day: 1 }, end: { month: 1, day: 6 } };
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe('isWithinDateWindow', () => {
  it('includes both ends of a window that wraps over New Year', () => {
    expect(isWithinDateWindow(day(2026, 12, 1), holidays)).toBe(true);
    expect(isWithinDateWindow(day(2026, 12, 25), holidays)).toBe(true);
    expect(isWithinDateWindow(day(2027, 1, 1), holidays)).toBe(true);
    expect(isWithinDateWindow(day(2027, 1, 6), holidays)).toBe(true);
  });

  it('excludes the days just outside it', () => {
    expect(isWithinDateWindow(day(2026, 11, 30), holidays)).toBe(false);
    expect(isWithinDateWindow(day(2027, 1, 7), holidays)).toBe(false);
    expect(isWithinDateWindow(day(2027, 7, 14), holidays)).toBe(false);
  });

  it('handles a window inside one year', () => {
    const october = { start: { month: 10, day: 20 }, end: { month: 10, day: 31 } };
    expect(isWithinDateWindow(day(2026, 10, 20), october)).toBe(true);
    expect(isWithinDateWindow(day(2026, 10, 31), october)).toBe(true);
    expect(isWithinDateWindow(day(2026, 11, 1), october)).toBe(false);
    expect(isWithinDateWindow(day(2026, 10, 19), october)).toBe(false);
  });
});

describe('activeSeason', () => {
  it('finds the holiday season in December and none in summer', () => {
    expect(activeSeason(day(2026, 12, 16))?.id).toBe('holidays');
    expect(activeSeason(day(2026, 7, 1))).toBeNull();
  });

  it('every season has a valid window', () => {
    for (const season of SEASONS) {
      for (const md of [season.window.start, season.window.end]) {
        expect(md.month).toBeGreaterThanOrEqual(1);
        expect(md.month).toBeLessThanOrEqual(12);
        expect(md.day).toBeGreaterThanOrEqual(1);
        expect(md.day).toBeLessThanOrEqual(31);
      }
    }
  });
});
