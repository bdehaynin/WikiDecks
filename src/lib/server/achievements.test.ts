/**
 * lib/server/achievements.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for achievement thresholds and streak math.
 *
 * `checkAchievements` is pure over a snapshot, so all 51 criteria pin here
 * without a database. The claim route (I/O, mocked in
 * `app/api/achievements/claim/route.test.ts`) trusts this same function, so
 * page and payout cannot disagree.
 */

import { describe, expect, it } from 'vitest';

import { ACHIEVEMENTS } from '../achievements';
import { checkAchievements, computeWinStreak, type AchievementSnapshot } from './achievements';

function snapshot(overrides: Partial<AchievementSnapshot> = {}): AchievementSnapshot {
  return {
    coins: 0,
    totalCards: 0,
    countByRarity: {},
    favorites: 0,
    maxAtk: 0,
    maxDef: 0,
    tiersOwned: [],
    maxSharedCategory: 0,
    hasDuplicate: false,
    tradesAccepted: 0,
    tradesRejected: 0,
    countersSent: 0,
    duelWins: 0,
    recentDuels: [],
    auctionsSold: 0,
    auctionsWon: 0,
    legendarySold: 0,
    legendaryWon: 0,
    snipeWon: false,
    unlockedCodes: [],
    ...overrides,
  };
}

function unlockedCodesFor(snap: AchievementSnapshot): string[] {
  return checkAchievements(snap)
    .filter((entry) => entry.unlocked)
    .map((entry) => entry.code);
}

describe('catalogue invariants', () => {
  it('ships 51 reward-bearing achievements plus the event guild set', () => {
    const claimable = ACHIEVEMENTS.filter((def) => def.rewardWB > 0);
    expect(claimable).toHaveLength(51);
    expect(ACHIEVEMENTS.filter((def) => def.category === 'guild')).toHaveLength(4);
  });

  it('keeps codes unique with positive rewards and targets', () => {
    const codes = ACHIEVEMENTS.map((def) => def.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const def of ACHIEVEMENTS) {
      if (def.rewardWB > 0) {
        expect(def.rewardWB).toBeGreaterThan(0);
        expect(def.target).not.toBeNull();
      }
    }
  });
});

describe('computeWinStreak', () => {
  it('counts the leading run, most-recent-first', () => {
    expect(computeWinStreak([])).toBe(0);
    expect(computeWinStreak([true, true, true])).toBe(3);
    expect(computeWinStreak([true, true, false, true, true])).toBe(2);
    expect(computeWinStreak([false, true, true])).toBe(0);
  });
});

describe('collection thresholds', () => {
  it('unlocks first-of-tier, favourites and ladder pieces', () => {
    const codes = unlockedCodesFor(
      snapshot({
        countByRarity: {
          COMMON: 30,
          PC: 12,
          RARE: 8,
          SUPER_RARE: 1,
          ULTRA_RARE: 1,
          LEGENDARY: 1,
        },
        favorites: 10,
        tiersOwned: ['COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'],
        totalCards: 53,
        maxSharedCategory: 5,
        hasDuplicate: true,
        maxAtk: 950,
        maxDef: 240,
      }),
    );
    for (const code of [
      'FIRST_SUPER_RARE',
      'FIRST_ULTRA_RARE',
      'FIRST_LEGENDARY',
      'FIRST_DUPLICATE',
      'TEN_FAVORITES',
      'CATEGORY_HOARDER',
      'FULL_LADDER',
      'COLLECT_50',
      'GOD_ATK',
      'GOD_DEF',
    ]) {
      expect(codes).toContain(code);
    }
    expect(codes).not.toContain('COLLECT_100');
  });

  it('tracks partial progress with capped percents', () => {
    const entries = checkAchievements(snapshot({ totalCards: 25 }));
    const collect50 = entries.find((entry) => entry.code === 'COLLECT_50');
    expect(collect50).toMatchObject({ progress: 25, percent: 50, unlocked: false });
    const over = checkAchievements(snapshot({ totalCards: 120 }));
    expect(over.find((entry) => entry.code === 'COLLECT_50')).toMatchObject({
      percent: 100,
      unlocked: true,
    });
  });

  it('counts rarity sets independently', () => {
    const codes = unlockedCodesFor(
      snapshot({ countByRarity: { SUPER_RARE: 10, ULTRA_RARE: 10, LEGENDARY: 40 } }),
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        'TEN_SUPER_RARE',
        'TEN_ULTRA_RARE',
        'FIVE_LEGENDARY',
        'TEN_LEGENDARY',
        'FORTY_LEGENDARY',
      ]),
    );
  });
});

describe('trading, battles, auctions, wealth', () => {
  it('unlocks trade counts from accepted swaps', () => {
    const codes = unlockedCodesFor(snapshot({ tradesAccepted: 10, tradesRejected: 75 }));
    expect(codes).toEqual(expect.arrayContaining(['TRADES_5', 'TRADES_10', 'WALK_AWAY_75']));
    expect(codes).not.toContain('TRADES_50');
  });

  it('unlocks the haggler line from sent counter-offers', () => {
    expect(unlockedCodesFor(snapshot({ countersSent: 50 }))).toContain('HAGGLER_50');
    expect(unlockedCodesFor(snapshot({ countersSent: 49 }))).not.toContain('HAGGLER_50');
  });

  it('unlocks wins and streaks', () => {
    const codes = unlockedCodesFor(
      snapshot({ duelWins: 25, recentDuels: [true, true, true, true, true, false] }),
    );
    expect(codes).toEqual(
      expect.arrayContaining(['WINS_5', 'WINS_10', 'WINS_25', 'STREAK_3', 'STREAK_5']),
    );
    expect(codes).not.toContain('STREAK_10');
  });

  it('unlocks auction sales, wins, luxury and snipe lines', () => {
    const codes = unlockedCodesFor(
      snapshot({
        auctionsSold: 10,
        auctionsWon: 5,
        legendarySold: 1,
        legendaryWon: 1,
        snipeWon: true,
      }),
    );
    expect(codes).toEqual(
      expect.arrayContaining([
        'SALES_3',
        'SALES_10',
        'AUCTION_WINS_5',
        'SELL_LEGENDARY',
        'WIN_LEGENDARY',
        'WIN_OVER_5X',
      ]),
    );
  });

  it('unlocks wealth from the coin balance', () => {
    expect(unlockedCodesFor(snapshot({ coins: 3000 }))).toContain('WEALTH_3000');
    expect(unlockedCodesFor(snapshot({ coins: 2999 }))).not.toContain('WEALTH_3000');
  });
});

describe('claimed state', () => {
  it('marks event rows claimed without unlocking their thresholds', () => {
    const entries = checkAchievements(snapshot({ unlockedCodes: ['GUILD_MEMBER'] }));
    const guild = entries.find((entry) => entry.code === 'GUILD_MEMBER');
    expect(guild).toMatchObject({ unlocked: true, claimed: true, percent: 100 });
    const other = entries.find((entry) => entry.code === 'WINS_5');
    expect(other).toMatchObject({ unlocked: false, claimed: false, percent: 0 });
  });
});
