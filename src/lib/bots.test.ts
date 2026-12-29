import { describe, expect, it } from 'vitest';

import {
  BOT_BATTLE_CHANCE,
  botBattleDue,
  BOT_COIN_CEILING,
  BOT_LISTING_MAX_HOURS,
  BOT_LISTING_MIN_HOURS,
  botRosterName,
  botAcceptsTrade,
  BOT_DAILY_TRADES_PER_PLAYER,
  botListingsWanted,
  BOT_DAILY_ROUND,
  botMarketKey,
  BOT_STARTER_CARDS,
  BOT_VALUE_MAX_SHARE,
  BOT_VALUE_MIN_SHARE,
  BOT_COIN_FLOOR,
  BOT_DAILY_BUY_BUDGET,
  BOT_DAILY_BUYS_PER_SELLER,
  botAnswer,
  botAttackCard,
  botBidAmount,
  botCardValue,
  botCoinAdjustment,
  botStarterCards,
  botFairPrice,
  botLastCallPrice,
  botListingHours,
  botListingPrices,
  botsEnabledFlag,
  utcDayKey,
  utcDayStart,
} from './bots';
import { BOT_ROSTER } from './bot-names';
import { usernameBlocked } from './username';

describe('botsEnabledFlag', () => {
  it('is on only for "1"', () => {
    expect(botsEnabledFlag('1')).toBe(true);
    expect(botsEnabledFlag(undefined)).toBe(false);
    expect(botsEnabledFlag('true')).toBe(false);
    expect(botsEnabledFlag('0')).toBe(false);
  });
});

describe('botLastCallPrice', () => {
  const lot = {
    rarity: 'RARE' as const,
    cardId: 'card-7',
    spentToday: 0,
    boughtFromSellerToday: 0,
  };
  const value = botCardValue('RARE', 'card-7');

  it('pays the value of the card itself, not one price per rarity', () => {
    expect(botLastCallPrice({ ...lot, startingBid: 1 })).toBe(value);
    expect(botLastCallPrice({ ...lot, startingBid: value })).toBe(value);
    expect(botLastCallPrice({ ...lot, cardId: 'card-8', startingBid: 1 })).toBe(
      botCardValue('RARE', 'card-8'),
    );
  });

  it('passes when the seller asks for more than the card is worth', () => {
    expect(botLastCallPrice({ ...lot, startingBid: value + 1 })).toBeNull();
  });

  it('respects the per-seller cap and the daily budget', () => {
    expect(
      botLastCallPrice({
        ...lot,
        startingBid: 10,
        boughtFromSellerToday: BOT_DAILY_BUYS_PER_SELLER,
      }),
    ).toBeNull();
    expect(
      botLastCallPrice({ ...lot, startingBid: 10, spentToday: BOT_DAILY_BUY_BUDGET }),
    ).toBeNull();
  });
});

describe('botCardValue', () => {
  it('stays in the range for its rarity and is the same for one card', () => {
    const fair = botFairPrice('RARE');
    const values = new Set<number>();
    for (let index = 0; index < 50; index += 1) {
      const value = botCardValue('RARE', `card-${index}`);
      expect(value).toBeGreaterThanOrEqual(Math.round(fair * BOT_VALUE_MIN_SHARE));
      expect(value).toBeLessThanOrEqual(Math.round(fair * BOT_VALUE_MAX_SHARE));
      values.add(value);
    }
    expect(values.size).toBeGreaterThan(10);
    expect(botCardValue('RARE', 'card-7')).toBe(botCardValue('RARE', 'card-7'));
  });
});

describe('botListingPrices', () => {
  it('opens below the value with no Buy now price', () => {
    for (const roll of [0, 0.5, 0.999]) {
      const prices = botListingPrices(120, () => roll);
      expect(prices.startingBid).toBeLessThan(120);
      expect(prices).not.toHaveProperty('buyoutPrice');
    }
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
  it('has 2,000 unique, plain names that follow the player rules', () => {
    expect(BOT_ROSTER).toHaveLength(2_000);
    expect(new Set(BOT_ROSTER.map((name) => name.toLowerCase())).size).toBe(2_000);
    for (const name of BOT_ROSTER) {
      expect(name).toMatch(/^[a-zA-Z0-9_-]{3,24}$/);
      expect(usernameBlocked(name)).toBe(false);
      expect(botRosterName(name)).toBe(name);
    }
  });

  it('keeps the names of the bots that already exist, and adds after them', () => {
    expect(BOT_ROSTER[0]).toBe('Marginalia');
    expect(BOT_ROSTER[507]).toBe('DapperSaga');
    expect(BOT_ROSTER[508]).toBe('MossyHeron');
  });
});

describe('botRosterName', () => {
  it('drops the legacy ending, whatever its case', () => {
    expect(botRosterName('NobleAtlas_PNJ')).toBe('NobleAtlas');
    expect(botRosterName('Lumen_Ink_pnj')).toBe('Lumen_Ink');
    expect(botRosterName('Marginalia')).toBe('Marginalia');
  });
});

describe('botBidAmount', () => {
  it("bids at least the minimum and never above the card's value", () => {
    for (const roll of [0, 0.5, 0.999]) {
      const amount = botBidAmount(50, 40, () => roll);
      expect(amount).not.toBeNull();
      expect(amount!).toBeGreaterThanOrEqual(40);
      expect(amount!).toBeLessThanOrEqual(50);
    }
  });

  it("passes once the minimum is above the card's value", () => {
    expect(botBidAmount(50, 51, () => 0)).toBeNull();
  });
});

describe('botListingHours', () => {
  it('stays within the spread', () => {
    expect(botListingHours(() => 0)).toBe(BOT_LISTING_MIN_HOURS);
    expect(botListingHours(() => 0.9999)).toBeLessThanOrEqual(BOT_LISTING_MAX_HOURS);
    expect(botListingHours(() => 0.9999)).toBeGreaterThan(BOT_LISTING_MAX_HOURS - 1);
  });

  it('closes lots opened together at different moments', () => {
    // Whole hours gave both of these the same countdown.
    expect(botListingHours(() => 0.5)).not.toBe(botListingHours(() => 0.501));
  });
});

describe('botStarterCards', () => {
  it('always gives the fixed set', () => {
    const cards = botStarterCards(() => 0.99);
    expect(cards).toEqual(BOT_STARTER_CARDS);
  });

  it('adds one top card when the draw is lucky', () => {
    const cards = botStarterCards(() => 0);
    expect(cards.ULTRA_RARE).toBe(1);
    expect(cards.LEGENDARY).toBe(1);
    expect(cards.COMMON).toBe(BOT_STARTER_CARDS.COMMON);
  });
});

describe('botAcceptsTrade', () => {
  const card = (cardId: string) => ({ rarity: 'RARE' as const, cardId });
  const worth = (cardId: string) => botCardValue('RARE', cardId);

  it('accepts an offer worth at least 10% more than what it gives', () => {
    const coinsIn = Math.ceil(worth('x') * 1.1);
    expect(
      botAcceptsTrade({
        gives: [card('x')],
        gets: [],
        coinsOut: 0,
        coinsIn,
        acceptedTodayFromPlayer: 0,
      }),
    ).toBe(true);
  });

  it('declines an even or worse swap, and empty offers', () => {
    expect(
      botAcceptsTrade({
        gives: [card('x')],
        gets: [],
        coinsOut: 0,
        coinsIn: worth('x'),
        acceptedTodayFromPlayer: 0,
      }),
    ).toBe(false);
    expect(
      botAcceptsTrade({ gives: [], gets: [], coinsOut: 0, coinsIn: 0, acceptedTodayFromPlayer: 0 }),
    ).toBe(false);
  });

  it('stops after the daily cap with one player', () => {
    expect(
      botAcceptsTrade({
        gives: [],
        gets: [card('y')],
        coinsOut: 0,
        coinsIn: 0,
        acceptedTodayFromPlayer: BOT_DAILY_TRADES_PER_PLAYER,
      }),
    ).toBe(false);
  });
});

describe('botBattleDue', () => {
  it('plays a bot battle on about one market run in four', () => {
    expect(BOT_BATTLE_CHANCE).toBeGreaterThan(0);
    expect(BOT_BATTLE_CHANCE).toBeLessThan(1);
    expect(botBattleDue(() => 0)).toBe(true);
    expect(botBattleDue(() => BOT_BATTLE_CHANCE - 0.01)).toBe(true);
    expect(botBattleDue(() => BOT_BATTLE_CHANCE)).toBe(false);
    expect(botBattleDue(() => 0.99)).toBe(false);
  });
});

describe('botListingsWanted', () => {
  it('fills the market up to its size and never past it', () => {
    expect(botListingsWanted(BOT_DAILY_ROUND, 0)).toBe(BOT_DAILY_ROUND.listings);
    expect(botListingsWanted(BOT_DAILY_ROUND, BOT_DAILY_ROUND.liveLots - 5)).toBe(5);
    expect(botListingsWanted(BOT_DAILY_ROUND, BOT_DAILY_ROUND.liveLots + 20)).toBe(0);
  });
});

describe('botMarketKey', () => {
  it('fits the 10 characters of bot_ticks.day and differs from the day itself', () => {
    const now = new Date('2026-12-29T12:00:00Z');
    expect(botMarketKey(now)).toBe('m20261229');
    expect(botMarketKey(now)).not.toBe(utcDayKey(now));
  });
});
