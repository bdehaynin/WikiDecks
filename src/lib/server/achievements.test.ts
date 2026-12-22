/**
 * lib/server/achievements.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for achievement thresholds and streak math.
 *
 * `checkAchievements` is pure over a snapshot, so every criterion pins here
 * without a database. The claim route (I/O, mocked in
 * `app/api/achievements/claim/route.test.ts`) trusts this same function, so
 * page and payout cannot disagree.
 */

import { describe, expect, it } from 'vitest';

import { ACHIEVEMENTS, ACHIEVEMENT_SERIES, achievementByCode } from '../achievements';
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
    topCategoryName: null,
    hasDuplicate: false,
    tradesAccepted: 0,
    duelWins: 0,
    recentDuels: [],
    auctionsSold: 0,
    auctionsWon: 0,
    legendarySold: 0,
    legendaryWon: 0,
    snipeWon: false,
    unlockedCodes: [],
    claimedCodes: [],
    ...overrides,
  };
}

function unlockedCodesFor(snap: AchievementSnapshot): string[] {
  return checkAchievements(snap)
    .filter((entry) => entry.unlocked)
    .map((entry) => entry.code);
}

describe('catalogue invariants', () => {
  it('pays WikiCoins for every achievement, the four guild ones included', () => {
    expect(ACHIEVEMENTS).toHaveLength(52);
    expect(ACHIEVEMENTS.every((def) => def.rewardWB > 0)).toBe(true);
    const guild = ACHIEVEMENTS.filter((def) => def.category === 'guild');
    expect(guild.map((def) => [def.rewardWB, def.target])).toEqual([
      [25, null],
      [25, null],
      [25, null],
      [25, null],
    ]);
  });

  it('keeps codes unique, with a target for every non-guild code and a link for all', () => {
    const codes = ACHIEVEMENTS.map((def) => def.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const def of ACHIEVEMENTS) {
      if (def.category !== 'guild') expect(def.target).not.toBeNull();
      expect(def.href).toMatch(/^\//);
    }
  });

  it('never brings back the retired trade codes', () => {
    for (const code of ['TRADES_10', 'TRADES_50', 'TRADES_300', 'HAGGLER_50', 'WALK_AWAY_75']) {
      expect(achievementByCode(code)).toBeNull();
    }
  });

  it('keeps the long-term collection goals as they were', () => {
    expect(achievementByCode('COLLECT_30000')?.rewardWB).toBe(1000);
    expect(achievementByCode('COLLECT_50000')?.rewardWB).toBe(2000);
    expect(achievementByCode('COLLECT_100000')?.rewardWB).toBe(3000);
  });

  it('pays every collection tier more than the one before it', () => {
    const codes = [
      'COLLECT_1000',
      'COLLECT_2500',
      'COLLECT_5000',
      'COLLECT_10000',
      'COLLECT_30000',
    ];
    const rewards = codes.map((code) => achievementByCode(code)?.rewardWB ?? 0);
    expect(rewards).toEqual([250, 400, 600, 800, 1000]);
  });

  it('orders each series from its lowest tier, within one category', () => {
    for (const [series, codes] of Object.entries(ACHIEVEMENT_SERIES)) {
      const defs = codes.map((code) => achievementByCode(code)!);
      expect(defs.every((def) => def.series === series)).toBe(true);
      expect(new Set(defs.map((def) => def.category)).size).toBe(1);
      const targets = defs.map((def) => def.target ?? 0);
      expect([...targets].sort((a, b) => a - b)).toEqual(targets);
    }
  });
});

describe('computeWinStreak', () => {
  it('finds the best run in the recent battles, most-recent-first', () => {
    expect(computeWinStreak([])).toBe(0);
    expect(computeWinStreak([true, true, true])).toBe(3);
    expect(computeWinStreak([true, true, false, true, true, true])).toBe(3);
    expect(computeWinStreak([false, true, true])).toBe(2);
    expect(computeWinStreak([false, false])).toBe(0);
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
        maxAtk: 9_950,
        maxDef: 9_600,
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
    const codes = unlockedCodesFor(snapshot({ tradesAccepted: 5 }));
    expect(codes).toEqual(expect.arrayContaining(['TRADES_1', 'TRADES_5']));
    expect(codes).not.toContain('TRADES_25');
  });

  it('unlocks wins and streaks, even when the streak just ended', () => {
    const codes = unlockedCodesFor(
      snapshot({ duelWins: 25, recentDuels: [false, true, true, true, true, true, false] }),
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

describe('reached and claimed state', () => {
  it('makes an event-awarded guild row ready to claim', () => {
    const entries = checkAchievements(snapshot({ unlockedCodes: ['GUILD_MEMBER'] }));
    const guild = entries.find((entry) => entry.code === 'GUILD_MEMBER');
    expect(guild).toMatchObject({ unlocked: true, claimed: false, percent: 100 });
    const other = entries.find((entry) => entry.code === 'WINS_5');
    expect(other).toMatchObject({ unlocked: false, claimed: false, percent: 0 });
  });

  it('keeps a reached goal earned after the number drops', () => {
    const entries = checkAchievements(snapshot({ coins: 40, unlockedCodes: ['WEALTH_3000'] }));
    expect(entries.find((entry) => entry.code === 'WEALTH_3000')).toMatchObject({
      progress: 40,
      percent: 100,
      unlocked: true,
      claimed: false,
    });
  });

  it('marks claimed only the codes whose coins were collected', () => {
    const entries = checkAchievements(
      snapshot({
        totalCards: 60,
        unlockedCodes: ['COLLECT_50', 'GUILD_MEMBER'],
        claimedCodes: ['COLLECT_50'],
      }),
    );
    expect(entries.find((entry) => entry.code === 'COLLECT_50')?.claimed).toBe(true);
    expect(entries.find((entry) => entry.code === 'GUILD_MEMBER')?.claimed).toBe(false);
  });

  it('names the rarities still missing for Showcase', () => {
    const entries = checkAchievements(
      snapshot({ tiersOwned: ['COMMON', 'PC', 'RARE', 'SUPER_RARE'] }),
    );
    expect(entries.find((entry) => entry.code === 'FULL_LADDER')?.detail).toBe(
      'Missing: Ultra Rare, Legendary',
    );
  });

  it('names the closest category for Stockpiler', () => {
    const entries = checkAchievements(
      snapshot({ maxSharedCategory: 2, topCategoryName: 'Rivers of France' }),
    );
    expect(entries.find((entry) => entry.code === 'CATEGORY_HOARDER')?.detail).toBe(
      'Closest: Rivers of France',
    );
    expect(checkAchievements(snapshot()).find((e) => e.code === 'CATEGORY_HOARDER')?.detail).toBe(
      null,
    );
  });

  it('never names a Wikipedia housekeeping category for Stockpiler', () => {
    for (const name of ['Articles with short description', 'Living people', 'Asian beetle stubs']) {
      const entries = checkAchievements(snapshot({ maxSharedCategory: 3, topCategoryName: name }));
      expect(entries.find((entry) => entry.code === 'CATEGORY_HOARDER')?.detail).toBeNull();
    }
  });
});
