/**
 * Amounts and limits the owner chose. They are written out here a second time
 * on purpose: a slip in one of them breaks nothing else, it just quietly pays
 * players too much or too little. A deliberate change edits both places, with
 * the owner's say-so (AGENTS.md, "Economy").
 */
import { describe, expect, it } from 'vitest';

import {
  AUCTION_DEFAULT_DURATION_HOURS,
  AUCTION_MAX_DURATION_HOURS,
  AUCTION_MAX_PRICE,
  AUCTION_MAX_STARTING_BID,
  AUCTION_MIN_BID,
  AUCTION_MIN_RAISE_BPS,
  MARKETPLACE_FEE_BPS,
  SNIPE_EXTENSION_MS,
  SNIPE_WINDOW_MS,
} from './auctions';
import { COLLECTION_SET_REWARDS } from './collection-set-rewards';
import {
  dailyStreakStatus,
  DAILY_OWNED_CARD_BONUS,
  DAILY_STREAK_REWARDS,
  rewardForDay,
  streakDay,
} from './daily-streak';
import {
  ABNORMAL_PRICE_MULTIPLE,
  PAID_BATTLES_PER_DAY,
  PAID_BATTLES_PER_PAIR,
  REDUCED_BATTLE_SHARE,
  REDUCED_BATTLES_PER_PAIR,
  SALE_PAIR_DAYS,
} from './fair-play';
import { FIRST_STEPS_WINDOW_DAYS, isNewcomer, planFirstStepClaim } from './first-steps';
import { CHEST_GOALS, CHEST_TIERS, chestCoins } from './guild-chest';
import {
  BOT_WIN_GUILD_POINTS,
  GIFT_POINTS_BY_RARITY,
  GUILD_CREATE_COST,
  GUILD_MAX_MEMBERS,
  GUILD_WIN_POINTS,
  WEEKLY_GUILD_REWARDS,
  WEEKLY_REWARD_MIN_PLAYERS,
} from './guilds';
import { isProTier, PRO_DAILY_WINDOW_MS, PRO_PRICE_USD_MONTHLY } from './pro';
import { QUEST_BONUS_COINS, QUEST_BONUS_ID, questCoins, QUESTS } from './weekly-quests';
import {
  BATTLE_EXPIRY_MS,
  DEFENSE_QUESTION_MS,
  PARTY_MIN,
  PARTY_QUESTIONS,
  QUESTION_MS,
  TURN_MS,
  WIKI_BATTLE_LOSS_COINS,
  WIKI_BATTLE_WIN_COINS,
} from './wiki-battle';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('the daily check-in', () => {
  it('pays 10, 10, 15, 15, 20, 25, 50, then starts again', () => {
    expect(DAILY_STREAK_REWARDS).toEqual([10, 10, 15, 15, 20, 25, 50]);
    const paid = Array.from({ length: 9 }, (_, i) => rewardForDay(streakDay(i + 1)));
    expect(paid).toEqual([10, 10, 15, 15, 20, 25, 50, 10, 10]);
    expect(DAILY_OWNED_CARD_BONUS).toBe(15);
  });

  it('never pays outside the seven days', () => {
    expect(streakDay(0)).toBe(1);
    expect(rewardForDay(0)).toBe(10);
    expect(rewardForDay(12)).toBe(50);
  });

  it('gives a new streak its grace day back', () => {
    const now = new Date('2027-01-10T12:00:00Z');
    const played = { streak: 5, best: 9, graceUsed: true };
    const yesterday = { ...played, lastClaimDate: new Date('2027-01-09T00:00:00Z') };
    const lastWeek = { ...played, lastClaimDate: new Date('2027-01-03T00:00:00Z') };
    expect(dailyStreakStatus(yesterday, now).graceAvailable).toBe(false);
    expect(dailyStreakStatus(lastWeek, now).graceAvailable).toBe(true);
  });
});

describe('weekly quests', () => {
  it('asks for and pays what was agreed', () => {
    const agreed = Object.values(QUESTS).map((q) => [q.id, q.goal, q.coins]);
    expect(agreed).toEqual([
      ['win_battles', 2, 40],
      ['open_boosters', 3, 40],
      ['bid_auctions', 2, 40],
      ['list_auction', 1, 40],
      ['send_trade', 1, 40],
      ['add_friend', 1, 40],
      ['sell_auction', 1, 40],
    ]);
    expect(QUEST_BONUS_COINS).toBe(60);
  });

  it('pays the quest that was claimed, and nothing for one that is not on the list', () => {
    const quests = [
      { ...QUESTS.win_battles, coins: 1 },
      { ...QUESTS.send_trade, coins: 2 },
    ];
    expect(questCoins('win_battles', quests)).toBe(1);
    expect(questCoins('send_trade', quests)).toBe(2);
    expect(questCoins(QUEST_BONUS_ID, quests)).toBe(60);
    expect(questCoins('add_friend', quests)).toBe(0);
  });
});

describe('guild chests', () => {
  it('asks for and pays what was agreed', () => {
    expect(CHEST_GOALS.map((g) => [g.kind, g.perMember])).toEqual([
      ['cards', 40],
      ['battles', 3],
      ['gifts', 1],
    ]);
    expect(CHEST_TIERS.map((t) => chestCoins(t.tier))).toEqual([25, 50, 100]);
    expect(chestCoins(4)).toBe(0);
  });
});

describe('collection sets', () => {
  it('pays between the agreed bounds of each size, in steps of 50', () => {
    const bounds = { Medium: [50, 150], Large: [200, 350], Apex: [400, 600] } as const;
    for (const set of COLLECTION_SET_REWARDS) {
      const [least, most] = bounds[set.tier];
      expect(set.rewardCoins).toBeGreaterThanOrEqual(least);
      expect(set.rewardCoins).toBeLessThanOrEqual(most);
      expect(set.rewardCoins % 50).toBe(0);
    }
  });
});

describe('battles', () => {
  it('pays 50 to the winner and 10 to the loser', () => {
    expect([WIKI_BATTLE_WIN_COINS, WIKI_BATTLE_LOSS_COINS]).toEqual([50, 10]);
  });

  it('leaves a full day to answer a challenge and to play a turn', () => {
    expect([BATTLE_EXPIRY_MS, TURN_MS]).toEqual([DAY, DAY]);
  });

  it('gives 20 seconds to a question in a battle, 15 in a group game of 15 questions', () => {
    expect([DEFENSE_QUESTION_MS, QUESTION_MS]).toEqual([20_000, 15_000]);
    expect([PARTY_MIN, PARTY_QUESTIONS]).toEqual([3, 15]);
  });
});

describe('fair play', () => {
  it('keeps the agreed limits', () => {
    expect([PAID_BATTLES_PER_PAIR, REDUCED_BATTLES_PER_PAIR, PAID_BATTLES_PER_DAY]).toEqual([
      3, 3, 20,
    ]);
    expect(REDUCED_BATTLE_SHARE).toBe(0.25);
    expect(SALE_PAIR_DAYS).toBe(7);
    expect(ABNORMAL_PRICE_MULTIPLE).toBe(10);
  });
});

describe('first steps', () => {
  const created = new Date('2027-01-01T09:00:00Z');
  const after = (ms: number) => new Date(created.getTime() + ms);

  it('pays for 30 days, to the minute, and never after', () => {
    expect(FIRST_STEPS_WINDOW_DAYS).toBe(30);
    expect(isNewcomer(created, after(30 * DAY - 1))).toBe(true);
    expect(isNewcomer(created, after(30 * DAY))).toBe(false);
    const claim = (now: Date) =>
      planFirstStepClaim('open_pack', {
        progress: { open_pack: true } as never,
        claimed: [],
        createdAt: created,
        now,
      });
    expect(claim(after(30 * DAY - 1))).toMatchObject({ ok: true });
    expect(claim(after(30 * DAY))).toEqual({ ok: false, reason: 'NOT_NEWCOMER' });
  });
});

describe('PRO', () => {
  it('costs 7.99 a month and gives its pack every 24 hours', () => {
    expect(PRO_PRICE_USD_MONTHLY).toBe(7.99);
    expect(PRO_DAILY_WINDOW_MS).toBe(DAY);
  });

  it('is off once the date has passed or cannot be read', () => {
    expect(isProTier('PRO', new Date(Date.now() + HOUR))).toBe(true);
    expect(isProTier('PRO', new Date(Date.now() - 1))).toBe(false);
    expect(isProTier('PRO', 'not a date')).toBe(false);
  });
});

describe('auctions', () => {
  it('keeps 5% of a sale, asks 5% more per bid and adds a minute to a last-second one', () => {
    expect(MARKETPLACE_FEE_BPS).toBe(500);
    expect(AUCTION_MIN_RAISE_BPS).toBe(500);
    expect(SNIPE_WINDOW_MS).toBe(30_000);
    expect(SNIPE_EXTENSION_MS).toBe(60_000);
  });

  it('lasts three days by default and a week at most', () => {
    expect(AUCTION_DEFAULT_DURATION_HOURS).toBe(72);
    expect(AUCTION_MAX_DURATION_HOURS).toBe(168);
  });

  it('starts between 1 and 99,999 WikiCoins, and no price outgrows the database', () => {
    expect(AUCTION_MIN_BID).toBe(1);
    expect(AUCTION_MAX_STARTING_BID).toBe(99_999);
    expect(AUCTION_MAX_PRICE).toBe(2 ** 31 - 1);
  });
});

describe('guilds', () => {
  it('are free to start and hold 20 players', () => {
    expect(GUILD_CREATE_COST).toBe(0);
    expect(GUILD_MAX_MEMBERS).toBe(20);
  });

  it('pay the first three guilds of the week 100, 50 and 25, from three players up', () => {
    expect(WEEKLY_GUILD_REWARDS).toEqual([100, 50, 25]);
    expect(WEEKLY_REWARD_MIN_PLAYERS).toBe(3);
  });

  it('give 500 points for beating a player, 100 for a bot, and more for rarer gifts', () => {
    expect(GUILD_WIN_POINTS).toBe(500);
    expect(BOT_WIN_GUILD_POINTS).toBe(100);
    expect(GIFT_POINTS_BY_RARITY).toEqual({
      COMMON: 100,
      PC: 200,
      RARE: 300,
      SUPER_RARE: 500,
      ULTRA_RARE: 1000,
      LEGENDARY: 2000,
    });
  });
});
