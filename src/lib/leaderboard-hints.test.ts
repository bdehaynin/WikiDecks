import { describe, expect, it } from 'vitest';
import { earnsMedal, formatTimeLeft, isActivePlayer } from './leaderboard-hints';

describe('earnsMedal', () => {
  it('marks only a podium place that reaches the paying score', () => {
    expect(earnsMedal(1, 250, 250)).toBe(true);
    expect(earnsMedal(3, 900, 250)).toBe(true);
    expect(earnsMedal(4, 900, 250)).toBe(false);
    expect(earnsMedal(1, 249, 250)).toBe(false);
    expect(earnsMedal(1, 0, 0)).toBe(false);
  });
});

describe('isActivePlayer', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  it('keeps players seen in the last 60 days', () => {
    expect(isActivePlayer('2026-11-01T00:00:00Z', now)).toBe(true);
    expect(isActivePlayer(new Date('2026-10-01T00:00:00Z'), now)).toBe(false);
    expect(isActivePlayer(null, now)).toBe(false);
  });
});

describe('formatTimeLeft', () => {
  it('reads in days, hours or minutes', () => {
    expect(formatTimeLeft(((3 * 24 + 4) * 60 + 5) * 60_000)).toBe('3d 4h');
    expect(formatTimeLeft((5 * 60 + 20) * 60_000)).toBe('5h 20m');
    expect(formatTimeLeft(12 * 60_000)).toBe('12m');
    expect(formatTimeLeft(24 * 60 * 60_000)).toBe('24h');
    expect(formatTimeLeft(3 * 24 * 60 * 60_000)).toBe('3d');
    expect(formatTimeLeft(-5)).toBe('0m');
  });
});
