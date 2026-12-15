import { describe, expect, it } from 'vitest';

import {
  BOT_COIN_CEILING,
  BOT_LISTING_MAX_HOURS,
  BOT_LISTING_MIN_HOURS,
  BOT_NAME_SUFFIX,
  BOT_ROSTER,
  BOT_COIN_FLOOR,
  BOT_DAILY_BUY_BUDGET,
  BOT_DAILY_BUYS_PER_SELLER,
  botAnswer,
  botAttackCard,
  botBidAmount,
  botCoinAdjustment,
  botFairPrice,
  botLastCallPrice,
  botListingHours,
  botListingPrices,
  botsEnabledFlag,
  utcDayKey,
  utcDayStart,
} from './bots';
import { hasBotLabel } from './username';

describe('botsEnabledFlag', () => {
  it('is on only for "1"', () => {
    expect(botsEnabledFlag('1')).toBe(true);
    expect(botsEnabledFlag(undefined)).toBe(false);
    expect(botsEnabledFlag('true')).toBe(false);
    expect(botsEnabledFlag('0')).toBe(false);
  });
});

describe('botLastCallPrice', () => {
  const lot = { rarity: 'RARE' as const, spentToday: 0, boughtFromSellerToday: 0 };

  it('pays the fair price when the reserve is lower', () => {
    expect(botLastCallPrice({ ...lot, startingBid: 10 })).toBe(botFairPrice('RARE'));
  });

  it('pays the reserve when it is above fair but within the ceiling', () => {
    const reserve = botFairPrice('RARE') * 2;
    expect(botLastCallPrice({ ...lot, startingBid: reserve })).toBe(reserve);
  });

  it('skips lots priced far above fair', () => {
    expect(botLastCallPrice({ ...lot, startingBid: botFairPrice('RARE') * 2 + 1 })).toBeNull();
  });

  it('respects the per-seller cap and the daily budget', () => {
    expect(
      botLastCallPrice({ ...lot, startingBid: 10, boughtFromSellerToday: BOT_DAILY_BUYS_PER_SELLER }),
    ).toBeNull();
    expect(
      botLastCallPrice({ ...lot, startingBid: 10, spentToday: BOT_DAILY_BUY_BUDGET }),
    ).toBeNull();
  });
});

describe('botListingPrices', () => {
  it('opens below fair and buys out above it', () => {
    const fair = botFairPrice('SUPER_RARE');
    const prices = botListingPrices('SUPER_RARE');
    expect(prices.startingBid).toBeLessThan(fair);
    expect(prices.buyoutPrice).toBeGreaterThan(fair);
  });
});

describe('botCoinAdjustment', () => {
  it('tops up to the floor, burns above the ceiling, else nothing', () => {
    expect(botCoinAdjustment(0)).toBe(BOT_COIN_FLOOR);
    expect(botCoinAdjustment(BOT_COIN_CEILING + 500)).toBe(-500);
    expect(botCoinAdjustment(BOT_COIN_FLOOR + 1)).toBe(0);
  });
});

describe('botAnswer', () => {
  const question = { options: ['a', 'b', 'c', 'd'], answerIndex: 2 };

  it('answers right when the roll is under the accuracy', () => {
    expect(botAnswer(question, () => 0)).toBe(2);
  });

  it('never picks the right answer by accident when it misses', () => {
    for (const roll of [0.0, 0.3, 0.6, 0.99]) {
      let first = true;
      const random = () => {
        if (first) {
          first = false;
          return 0.99;
        }
        return roll;
      };
      expect(botAnswer(question, random)).not.toBe(2);
    }
  });
});

describe('botAttackCard', () => {
  it('only picks unused cards', () => {
    const deck = [{ copyId: 'a' }, { copyId: 'b' }, { copyId: 'c' }];
    expect(botAttackCard(deck, ['a', 'b'], () => 0.5)).toBe('c');
    expect(botAttackCard(deck, ['a', 'b', 'c'], () => 0.5)).toBeNull();
  });
});

describe('utc day helpers', () => {
  it('agree on the UTC day', () => {
    const now = new Date('2026-12-15T23:59:00Z');
    expect(utcDayKey(now)).toBe('2026-12-15');
    expect(utcDayStart(now).toISOString()).toBe('2026-12-15T00:00:00.000Z');
  });
});

describe('BOT_ROSTER', () => {
  it('has 200 unique, labelled names that follow the player rules', () => {
    expect(BOT_ROSTER).toHaveLength(200);
    expect(new Set(BOT_ROSTER.map((name) => name.toLowerCase())).size).toBe(200);
    for (const name of BOT_ROSTER) {
      expect(name).toMatch(/^[a-zA-Z0-9_-]{3,24}$/);
      expect(name.endsWith(BOT_NAME_SUFFIX)).toBe(true);
      expect(hasBotLabel(name)).toBe(true);
    }
  });

  it('keeps the first bots first', () => {
    expect(BOT_ROSTER[0]).toBe('Marginalia_PNJ');
  });
});

describe('botBidAmount', () => {
  it('bids at least the minimum and never above the fair price', () => {
    const fair = botFairPrice('RARE');
    for (const roll of [0, 0.5, 0.999]) {
      const amount = botBidAmount('RARE', 40, () => roll);
      expect(amount).not.toBeNull();
      expect(amount!).toBeGreaterThanOrEqual(40);
      expect(amount!).toBeLessThanOrEqual(fair);
    }
  });

  it('passes once the minimum is above the fair price', () => {
    expect(botBidAmount('RARE', botFairPrice('RARE') + 1, () => 0)).toBeNull();
  });
});

describe('botListingHours', () => {
  it('stays within the spread', () => {
    expect(botListingHours(() => 0)).toBe(BOT_LISTING_MIN_HOURS);
    expect(botListingHours(() => 0.9999)).toBe(BOT_LISTING_MAX_HOURS);
  });
});
