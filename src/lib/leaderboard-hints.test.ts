import { describe, expect, it } from 'vitest';
import {
  earnsMedal,
  formatTimeLeft,
  isActivePlayer,
  paidPodiumCount,
  pointsToPass,
  tabFromHash,
} from './leaderboard-hints';

describe('earnsMedal', () => {
  it('marks only a podium place that reaches the paying score', () => {
    expect(earnsMedal(1, 250, 250)).toBe(true);
    expect(earnsMedal(3, 900, 250)).toBe(true);
    expect(earnsMedal(4, 900, 250)).toBe(false);
    expect(earnsMedal(1, 249, 250)).toBe(false);
    expect(earnsMedal(1, 0, 0)).toBe(false);
  });
});

describe('paidPodiumCount', () => {
  it('counts podium rows that would be paid', () => {
    const rows = [
      { rank: 1, score: 900 },
      { rank: 2, score: 100 },
      { rank: 3, score: 0 },
    ];
    expect(paidPodiumCount(rows, 250)).toBe(1);
    expect(paidPodiumCount([], 250)).toBe(0);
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

describe('tabs', () => {
  it('reads a tab from the address', () => {
    expect(tabFromHash('#fame')).toBe('fame');
    expect(tabFromHash('ladder')).toBe('ladder');
    expect(tabFromHash('#nothing')).toBeNull();
    expect(tabFromHash('')).toBeNull();
  });

  it('sends the old weekly addresses to the Weekly tab', () => {
    expect(tabFromHash('#weekly')).toBe('weekly');
    expect(tabFromHash('#week')).toBe('weekly');
    expect(tabFromHash('#contest')).toBe('weekly');
  });
});

describe('formatTimeLeft', () => {
  it('reads in days, hours or minutes', () => {
    expect(formatTimeLeft(((3 * 24 + 4) * 60 + 5) * 60_000)).toBe('3d 4h');
    expect(formatTimeLeft((5 * 60 + 20) * 60_000)).toBe('5h 20m');
    expect(formatTimeLeft(12 * 60_000)).toBe('12m');
    expect(formatTimeLeft(-5)).toBe('0m');
  });
});

describe('pointsToPass', () => {
  const rows = [
    { rank: 1, score: 500 },
    { rank: 2, score: 300 },
  ];
  it('counts the points to pass the player just above', () => {
    expect(pointsToPass(rows, { rank: 2, score: 300 })).toBe(201);
    expect(pointsToPass(rows, { rank: 1, score: 500 })).toBeNull();
    expect(pointsToPass(rows, { rank: 9, score: 10 })).toBeNull();
    expect(pointsToPass(rows, null)).toBeNull();
  });
});
