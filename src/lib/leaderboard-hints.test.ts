import { describe, expect, it } from 'vitest';
import {
  defaultTab,
  earnsMedal,
  isActivePlayer,
  paidPodiumCount,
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

  it('opens on the contest unless it is empty while the week has players', () => {
    expect(defaultTab(5, 3)).toBe('contest');
    expect(defaultTab(0, 0)).toBe('contest');
    expect(defaultTab(0, 4)).toBe('week');
    expect(defaultTab(null, 4)).toBe('week');
  });
});
