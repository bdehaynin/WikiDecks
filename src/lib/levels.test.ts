/**
 * lib/levels.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for Dex levels.
 *
 * Experience equals the leaderboard score (collection power + duel bounty),
 * so the level formula is the only thing under test: quadratic cost,
 * exact inversion, sane progress fractions.
 */

import { describe, expect, it } from 'vitest';

import { experienceFor, levelForXp, xpForLevel } from './levels';

describe('xpForLevel', () => {
  it('prices levels quadratically from zero', () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(1000);
    expect(xpForLevel(3)).toBe(4000);
    expect(xpForLevel(4)).toBe(9000);
  });

  it('floors garbage at level one', () => {
    expect(xpForLevel(0)).toBe(0);
    expect(xpForLevel(-3)).toBe(0);
  });
});

describe('levelForXp', () => {
  it('starts at level one with nothing earned', () => {
    expect(levelForXp(0)).toEqual({ level: 1, current: 0, needed: 1000 });
  });

  it('levels up exactly on thresholds', () => {
    expect(levelForXp(1000)).toEqual({ level: 2, current: 0, needed: 3000 });
    expect(levelForXp(3999)).toEqual({ level: 2, current: 2999, needed: 3000 });
    expect(levelForXp(4000).level).toBe(3);
  });

  it('floors negative xp at zero', () => {
    expect(levelForXp(-50)).toEqual({ level: 1, current: 0, needed: 1000 });
  });
});

describe('experienceFor', () => {
  it('sums collection power and the duel bounty', () => {
    const cards = [{ atk: 100, def: 100, rarity: 'COMMON' as const }];
    expect(experienceFor(cards, 0)).toBe(200);
    // 200 power + 4 wins at 250 bounty.
    expect(experienceFor(cards, 4)).toBe(1200);
    expect(levelForXp(experienceFor(cards, 4)).level).toBe(2);
  });
});
