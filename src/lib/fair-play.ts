/**
 * lib/fair-play.ts
 * ---------------------------------------------------------------------------
 * The limits that keep one person with several accounts, or two accomplices,
 * from making coins, cards or ranking points out of nothing. Pure rules: the
 * server reads the day's activity in `lib/server/fair-play.ts`.
 *
 * They are set where someone who plays normally should not meet them: a fair
 * swap is never a gift, and friends can battle and trade as often as they
 * like. All "per day" limits follow the UTC day, like the other daily limits.
 */

import { botCardValue, botFairPrice } from '@/lib/bots';
import type { RarityTier } from '@/lib/scoring';

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/** An account counts as recent for this long, and until its email is verified. */
export const RECENT_ACCOUNT_DAYS = 7;

export function isRecentAccount(
  account: { createdAt: Date; emailVerifiedAt: Date | null },
  now: Date,
): boolean {
  return (
    account.emailVerifiedAt === null ||
    now.getTime() - account.createdAt.getTime() < RECENT_ACCOUNT_DAYS * DAY_MS
  );
}

// ---------------------------------------------------------------------------
// Gifts between friends
// ---------------------------------------------------------------------------

/** Most value a player can give away, or receive, in a day: a Legendary and a bit. */
export const GIFT_DAILY_LIMIT = 1_000;
/** The same for a recent account giving: a Super Rare and a bit. */
export const GIFT_DAILY_LIMIT_RECENT = 200;

export interface TradeStake {
  cards: ReadonlyArray<{ id: string; rarity: RarityTier }>;
  coins: number;
}

/**
 * What a trade gives away: the value one side gets beyond what it gives, or
 * null when the two sides are worth the same.
 *
 * Cards are counted twice, at their rarity's price and at their own usual
 * price (the one behind the trade's value check). The smaller gap counts, and
 * none does when the two disagree on who gives more: a swap of two cards of
 * one rarity is never a gift, and neither is a card sold at its usual price.
 */
export function giftInTrade(
  sender: TradeStake,
  receiver: TradeStake,
): { from: 'SENDER' | 'RECEIVER'; value: number } | null {
  const gap = (price: (card: TradeStake['cards'][number]) => number) => {
    const worth = ({ cards, coins }: TradeStake) =>
      cards.reduce((sum, card) => sum + price(card), coins);
    return worth(sender) - worth(receiver);
  };
  const byRarity = gap((card) => botFairPrice(card.rarity));
  const byCard = gap((card) => botCardValue(card.rarity, card.id));
  if (byRarity > 0 && byCard > 0) {
    return { from: 'SENDER', value: Math.min(byRarity, byCard) };
  }
  if (byRarity < 0 && byCard < 0) {
    return { from: 'RECEIVER', value: Math.min(-byRarity, -byCard) };
  }
  return null;
}

/** A trade that gives away more than is left for the day. */
export interface GiftRefusal {
  giverId: string;
  /** Whose limit is reached. */
  whose: 'giver' | 'receiver';
  /** What this trade gives away. */
  value: number;
  /** What could still be given or received today. */
  left: number;
  limit: number;
  /** The limit is the lower one of a recent account. */
  recent: boolean;
}

/** Whether a gift fits in what both players have left today. */
export function giftRefusal(gift: {
  giverId: string;
  value: number;
  giverRecent: boolean;
  givenToday: number;
  receivedToday: number;
}): GiftRefusal | null {
  const { giverId, value, giverRecent } = gift;
  const limit = giverRecent ? GIFT_DAILY_LIMIT_RECENT : GIFT_DAILY_LIMIT;
  const canGive = Math.max(0, limit - gift.givenToday);
  if (value > canGive) {
    return { giverId, whose: 'giver', value, left: canGive, limit, recent: giverRecent };
  }
  const canReceive = Math.max(0, GIFT_DAILY_LIMIT - gift.receivedToday);
  if (value > canReceive) {
    return {
      giverId,
      whose: 'receiver',
      value,
      left: canReceive,
      limit: GIFT_DAILY_LIMIT,
      recent: false,
    };
  }
  return null;
}

const amount = (value: number) => value.toLocaleString('en-US');

/** The refusal in words, for the player who sends or accepts the offer. */
export function giftRefusalMessage(
  refusal: GiftRefusal,
  viewerId: string,
  otherName = 'The other player',
): string {
  const { whose, value, left, limit, recent } = refusal;
  const viewerGives = refusal.giverId === viewerId;
  const mine = (whose === 'giver') === viewerGives;
  const verb = whose === 'giver' ? 'give' : 'receive';
  const gap = viewerGives
    ? `You give about ${amount(value)} WikiCoins more than you get.`
    : `You get about ${amount(value)} WikiCoins more than you give.`;
  const who = mine ? 'You' : otherName;
  const room =
    left > 0
      ? `${who} can ${verb} ${amount(left)} more in gifts today.`
      : `${who} can ${verb} no more gifts today.`;
  const rule = recent
    ? mine
      ? ` The limit goes from ${amount(limit)} to ${amount(GIFT_DAILY_LIMIT)} a day once your email is verified and your account is ${RECENT_ACCOUNT_DAYS} days old.`
      : ' New accounts start with a lower limit.'
    : '';
  return `${gap} ${room}${rule} Fair swaps have no limit.`;
}

// ---------------------------------------------------------------------------
// Battles between players
// ---------------------------------------------------------------------------

/** Battles against the same player, whoever challenged, that pay in full and score in a day. */
export const PAID_BATTLES_PER_PAIR = 3;
/** The next ones that day pay a share of the coins and no longer score. The rest are friendly. */
export const REDUCED_BATTLES_PER_PAIR = 3;
export const REDUCED_BATTLE_SHARE = 0.25;
/** Battles against players that pay in full in a day, whoever they are against. */
export const PAID_BATTLES_PER_DAY = 20;

export type BattlePay = 'full' | 'reduced' | 'none';

/** What the next battle of the day between two players pays. */
export function battlePay(today: {
  /** Paid in full and in part between these two. */
  pairFull: number;
  pairReduced: number;
  /** Paid in full to either player, whoever they were against: the higher count. */
  busiestFull: number;
}): BattlePay {
  if (today.busiestFull >= PAID_BATTLES_PER_DAY) return 'none';
  if (today.pairFull < PAID_BATTLES_PER_PAIR) return 'full';
  return today.pairReduced < REDUCED_BATTLES_PER_PAIR ? 'reduced' : 'none';
}

// ---------------------------------------------------------------------------
// Auctions between players
// ---------------------------------------------------------------------------

/** One sale to the same player in this many days scores and enters the price history. */
export const SALE_PAIR_DAYS = 7;
/** Most points one sale scores: this many times the usual price of the card's rarity. */
export const SALE_POINTS_PRICE_MULTIPLE = 2;
/** Most points a player's sales score in a day: two battle wins. */
export const SALE_POINTS_DAILY_LIMIT = 1_000;
/** A price beyond this many times the usual one tells nothing about the card's worth. */
export const ABNORMAL_PRICE_MULTIPLE = 10;
/** Below this a price is never abnormal: anyone may love a Common. */
export const ABNORMAL_PRICE_FLOOR = 500;

export function isAbnormalPrice(rarity: RarityTier, price: number): boolean {
  return price > Math.max(ABNORMAL_PRICE_FLOOR, botFairPrice(rarity) * ABNORMAL_PRICE_MULTIPLE);
}

/** What a sale between two players is worth to the rankings and the price history. */
export function saleStanding(sale: {
  rarity: RarityTier;
  price: number;
  /** Another sale between these two players within `SALE_PAIR_DAYS`, either way. */
  repeated: boolean;
  /** What the seller's other sales scored that day. */
  pointsToday: number;
}): { points: number; inPriceHistory: boolean } {
  if (sale.repeated) return { points: 0, inPriceHistory: false };
  return {
    points: Math.max(
      0,
      Math.min(
        sale.price,
        botFairPrice(sale.rarity) * SALE_POINTS_PRICE_MULTIPLE,
        SALE_POINTS_DAILY_LIMIT - sale.pointsToday,
      ),
    ),
    inPriceHistory: !isAbnormalPrice(sale.rarity, sale.price),
  };
}

/** A recent account bids up to this many times the usual price on a player's lot. */
export const RECENT_BID_PRICE_MULTIPLE = 3;
export const RECENT_BID_FLOOR = 100;

/** Highest bid of a recent account on another player's lot. */
export function recentBidLimit(rarity: RarityTier): number {
  return Math.max(RECENT_BID_FLOOR, botFairPrice(rarity) * RECENT_BID_PRICE_MULTIPLE);
}

export function recentBidMessage(limit: number): string {
  return `New accounts can bid up to ${amount(limit)} WikiCoins on this card. The limit goes away once your email is verified and your account is ${RECENT_ACCOUNT_DAYS} days old.`;
}
