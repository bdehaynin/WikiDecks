import { describe, expect, it } from 'vitest';

import {
  topPercentCutoff,
  WEEKLY_PLAYER_MIN_POINTS,
  weeklyPlayerReward,
  weeklyStanding,
} from './weekly-board';

describe('weeklyPlayerReward', () => {
  it('pays nothing below the minimum points, whatever the rank', () => {
    expect(weeklyPlayerReward(1, 10, WEEKLY_PLAYER_MIN_POINTS - 1)).toBe(0);
    expect(weeklyPlayerReward(5, 10, 0)).toBe(0);
  });

  it('pays the podium, then the top 10%, then participation', () => {
    expect(weeklyPlayerReward(1, 100, 5000)).toBe(500);
    expect(weeklyPlayerReward(2, 100, 4000)).toBe(300);
    expect(weeklyPlayerReward(3, 100, 3000)).toBe(200);
    expect(weeklyPlayerReward(4, 100, 2000)).toBe(150);
    expect(weeklyPlayerReward(10, 100, 1000)).toBe(150);
    expect(weeklyPlayerReward(11, 100, 900)).toBe(50);
    expect(weeklyPlayerReward(100, 100, WEEKLY_PLAYER_MIN_POINTS)).toBe(50);
  });

  it('keeps the top-percent tier past the podium on small boards', () => {
    expect(topPercentCutoff(5)).toBe(3);
    expect(weeklyPlayerReward(4, 5, 400)).toBe(50);
    expect(topPercentCutoff(200)).toBe(20);
  });
});

describe('weeklyStanding', () => {
  it('reports points to pass the next rank and the projected reward', () => {
    expect(weeklyStanding({ rank: 12, score: 900 }, { score: 1000 }, 100)).toEqual({
      rank: 12,
      score: 900,
      total: 100,
      projectedCoins: 50,
      pointsToNextRank: 101,
    });
  });

  it('has no next rank for 1st place', () => {
    expect(weeklyStanding({ rank: 1, score: 900 }, null, 3).pointsToNextRank).toBeNull();
  });
});
