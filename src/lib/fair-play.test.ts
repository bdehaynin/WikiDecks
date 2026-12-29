import { describe, expect, it } from 'vitest';

import { botCardValue, botFairPrice } from '@/lib/bots';
import {
  battlePay,
  giftInTrade,
  giftRefusal,
  giftRefusalMessage,
  isAbnormalPrice,
  isRecentAccount,
  recentBidLimit,
  saleStanding,
  type GiftRefusal,
} from './fair-play';

const now = new Date('2027-02-16T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const card = (rarity: 'COMMON' | 'RARE' | 'LEGENDARY', id: string = rarity) => ({ id, rarity });
const side = (coins: number, ...cards: ReturnType<typeof card>[]) => ({ coins, cards });

describe('isRecentAccount', () => {
  it('ends after seven days, once the email is verified', () => {
    expect(isRecentAccount({ createdAt: daysAgo(6), emailVerifiedAt: now }, now)).toBe(true);
    expect(isRecentAccount({ createdAt: daysAgo(7), emailVerifiedAt: now }, now)).toBe(false);
    expect(isRecentAccount({ createdAt: daysAgo(90), emailVerifiedAt: null }, now)).toBe(true);
  });
});

describe('giftInTrade', () => {
  it('never calls a swap of the same rarity a gift', () => {
    for (let n = 0; n < 50; n += 1) {
      expect(
        giftInTrade(side(0, card('LEGENDARY', `a${n}`)), side(0, card('LEGENDARY', `b${n}`))),
      ).toBeNull();
    }
  });

  it('never calls a card paid at its own usual price a gift', () => {
    for (let n = 0; n < 50; n += 1) {
      const price = botCardValue('RARE', `card${n}`);
      expect(giftInTrade(side(0, card('RARE', `card${n}`)), side(price))).toBeNull();
    }
  });

  it('counts coins given for nothing, from either side', () => {
    expect(giftInTrade(side(300), side(0))).toEqual({ from: 'SENDER', value: 300 });
    expect(giftInTrade(side(0), side(300))).toEqual({ from: 'RECEIVER', value: 300 });
  });

  it('counts a rare card against a common one, never beyond its rarity price', () => {
    const gift = giftInTrade(side(0, card('LEGENDARY')), side(0, card('COMMON')));
    expect(gift?.from).toBe('SENDER');
    expect(gift!.value).toBeGreaterThan(botFairPrice('LEGENDARY') / 2);
    expect(gift!.value).toBeLessThanOrEqual(botFairPrice('LEGENDARY'));
  });
});

describe('giftRefusal', () => {
  const gift = {
    giverId: 'ann',
    value: 800,
    giverRecent: false,
    givenToday: 0,
    receivedToday: 0,
  };

  it('lets a Legendary through as a present', () => {
    expect(giftRefusal({ ...gift, value: botFairPrice('LEGENDARY') })).toBeNull();
  });

  it('stops the second large gift of the day', () => {
    expect(giftRefusal({ ...gift, givenToday: 800 })).toMatchObject({ whose: 'giver', left: 200 });
  });

  it('keeps a recent account to small gifts', () => {
    expect(giftRefusal({ ...gift, value: 200, giverRecent: true })).toBeNull();
    expect(giftRefusal({ ...gift, value: 201, giverRecent: true })).toMatchObject({
      whose: 'giver',
      limit: 200,
      recent: true,
    });
  });

  it('stops many accounts filling one, whoever gives', () => {
    expect(giftRefusal({ ...gift, receivedToday: 800 })).toMatchObject({
      whose: 'receiver',
      left: 200,
    });
  });
});

describe('giftRefusalMessage', () => {
  const refusal: GiftRefusal = {
    giverId: 'ann',
    whose: 'giver',
    value: 1_500,
    left: 1_000,
    limit: 1_000,
    recent: false,
  };

  it('tells the giver what is left', () => {
    expect(giftRefusalMessage(refusal, 'ann', 'Bob')).toBe(
      'You give about 1,500 WikiCoins more than you get. You can give 1,000 more in gifts today. Fair swaps have no limit.',
    );
  });

  it('names the other player when their limit is reached', () => {
    expect(giftRefusalMessage({ ...refusal, whose: 'receiver', left: 0 }, 'ann', 'Bob')).toBe(
      'You give about 1,500 WikiCoins more than you get. Bob can receive no more gifts today. Fair swaps have no limit.',
    );
  });

  it('says when the lower limit of a new account ends, only to its owner', () => {
    const recent = { ...refusal, limit: 200, left: 200, recent: true };
    expect(giftRefusalMessage(recent, 'ann', 'Bob')).toContain('7 days old');
    expect(giftRefusalMessage(recent, 'bob')).toContain('New accounts start with a lower limit.');
  });
});

describe('saleStanding', () => {
  const sale = {
    rarity: 'RARE' as const,
    price: botFairPrice('RARE'),
    repeated: false,
    pointsToday: 0,
  };

  it('scores an ordinary sale in full', () => {
    expect(saleStanding(sale)).toEqual({ points: sale.price, inPriceHistory: true });
  });

  it('scores twice the usual price at most', () => {
    expect(saleStanding({ ...sale, price: 5_000 })).toEqual({
      points: botFairPrice('RARE') * 2,
      inPriceHistory: false,
    });
  });

  it('counts nothing for a repeated sale between the same two players', () => {
    expect(saleStanding({ ...sale, repeated: true })).toEqual({ points: 0, inPriceHistory: false });
  });

  it('stops scoring at the daily limit, but keeps the price', () => {
    expect(saleStanding({ ...sale, pointsToday: 1_000 })).toEqual({
      points: 0,
      inPriceHistory: true,
    });
  });
});

describe('prices', () => {
  it('leaves an excited bid on a cheap card alone', () => {
    expect(isAbnormalPrice('COMMON', 500)).toBe(false);
    expect(isAbnormalPrice('COMMON', 501)).toBe(true);
    expect(isAbnormalPrice('LEGENDARY', 5_000)).toBe(false);
  });

  it('lets a recent account bid well above the usual price', () => {
    expect(recentBidLimit('COMMON')).toBe(100);
    expect(recentBidLimit('LEGENDARY')).toBe(botFairPrice('LEGENDARY') * 3);
  });
});

describe('battlePay', () => {
  const pays = (pairFull: number, pairReduced = 0, busiestFull = pairFull) =>
    battlePay({ pairFull, pairReduced, busiestFull });
  it('pays three battles in full, three in part, then none', () => {
    expect([pays(0), pays(2), pays(3), pays(3, 2), pays(3, 3)]).toEqual([
      'full',
      'full',
      'reduced',
      'reduced',
      'none',
    ]);
  });
  it('pays nothing once either player had their daily total', () => {
    expect([pays(0, 0, 19), pays(0, 0, 20), pays(3, 0, 20)]).toEqual(['full', 'none', 'none']);
  });
});
