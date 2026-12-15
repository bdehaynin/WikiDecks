/**
 * lib/bots.ts
 * ---------------------------------------------------------------------------
 * Players run by the game ("bots"), so the first players always find someone
 * to trade with and to battle. Pure module - no I/O - so every rule below is
 * unit-testable.
 *
 * ## Rules (do not loosen without the owner's say-so)
 *
 * - Generous, never competing. A bot never bids. It only buys a player's lot
 *   at the close, when no player bid on it, so no player ever pays more
 *   because of a bot. It pays at least the seller's reserve.
 * - Fair sellers. Bots list cards from their own collection at the fair
 *   price table below, a little under it to open.
 * - Out of every ranking: the Hall of Fame, guild boards and weekly boards
 *   (`guildScoringDisabled`), the battle ladder (bot battles are unrated),
 *   monthly rewards, and the market price history (`MarketSale`).
 * - No private contact: bots never send direct messages, friend requests or
 *   trade offers, never post in guild chat, and refuse incoming requests.
 * - No real money: bots never buy coins, packs or PRO.
 * - Bounded coins: a daily budget caps what bots spend on players' lots, and
 *   the daily routine tops each bot up to a floor and burns anything above a
 *   ceiling, so bots never pile up or flood coins.
 * - Disclosed: the game's help text says the game includes players it runs.
 */

import type { RarityTier } from '@/lib/scoring';

/** Bots exist only while this is "1" (set per environment). */
export function botsEnabledFlag(value: string | undefined): boolean {
  return value === '1';
}

/** Usernames follow the player rules (letters, digits, `_`), no label. */
export const BOT_ROSTER: readonly string[] = [
  'Marginalia',
  'FootnoteFox',
  'IbidAndCo',
  'Lumen_Quill',
  'TeaAndTrivia',
  'Cartographe',
  'SidebarSam',
  'NovaArchive',
];

/** Starter collection minted once when a bot is created. */
export const BOT_STARTER_CARDS: Readonly<Partial<Record<RarityTier, number>>> = {
  COMMON: 10,
  PC: 6,
  RARE: 3,
  SUPER_RARE: 1,
};

/**
 * Fair price per rarity, in WikiCoins. Matches the merchant's opening table
 * (`lib/house.ts`) for the tiers both use.
 */
export const BOT_FAIR_PRICES: Readonly<Record<RarityTier, number>> = {
  COMMON: 5,
  PC: 20,
  RARE: 50,
  SUPER_RARE: 120,
  ULTRA_RARE: 300,
  LEGENDARY: 800,
};

export function botFairPrice(tier: RarityTier): number {
  return BOT_FAIR_PRICES[tier];
}

/** A bot buys a lot only if its reserve is at most this many fair prices. */
export const BOT_BUY_CEILING_MULTIPLE = 2;
/** Most coins all bots together spend on players' lots per UTC day. */
export const BOT_DAILY_BUY_BUDGET = 2_000;
/** Most lots bots buy from one seller per UTC day. */
export const BOT_DAILY_BUYS_PER_SELLER = 3;

/** Daily routine keeps each bot's balance between these two. */
export const BOT_COIN_FLOOR = 1_500;
export const BOT_COIN_CEILING = 4_000;

/** Live listings each bot keeps, and how long one runs. */
export const BOT_MAX_LISTINGS = 2;
export const BOT_LISTING_HOURS = 48;

/** Share of quiz answers a bot gets right when it defends. */
export const BOT_ACCURACY = 0.5;

/** Bots sitting in the starter guild, and at most one per player guild. */
export const BOT_STARTER_GUILD_SEATS = 4;
/** A bot joins a player guild only while at least this many seats stay free. */
export const BOT_GUILD_FREE_SEATS = 3;

/**
 * What a bot pays for an unsold lot at its close, or null when it passes.
 * It pays the fair price when the reserve is under it (generous), else the
 * reserve, and passes on lots priced far above fair.
 */
export function botLastCallPrice(input: {
  rarity: RarityTier;
  startingBid: number;
  spentToday: number;
  boughtFromSellerToday: number;
}): number | null {
  const fair = botFairPrice(input.rarity);
  if (!Number.isInteger(input.startingBid) || input.startingBid < 1) return null;
  if (input.startingBid > fair * BOT_BUY_CEILING_MULTIPLE) return null;
  if (input.boughtFromSellerToday >= BOT_DAILY_BUYS_PER_SELLER) return null;
  const price = Math.max(input.startingBid, fair);
  if (input.spentToday + price > BOT_DAILY_BUY_BUDGET) return null;
  return price;
}

/** Opening and buyout prices of a bot's own listing. */
export function botListingPrices(tier: RarityTier): { startingBid: number; buyoutPrice: number } {
  const fair = botFairPrice(tier);
  return {
    startingBid: Math.max(1, Math.round(fair * 0.8)),
    buyoutPrice: Math.max(2, Math.round(fair * 1.25)),
  };
}

/** Coin change the daily routine applies to one bot (positive mints). */
export function botCoinAdjustment(coins: number): number {
  if (coins < BOT_COIN_FLOOR) return BOT_COIN_FLOOR - coins;
  if (coins > BOT_COIN_CEILING) return BOT_COIN_CEILING - coins;
  return 0;
}

/**
 * The option a defending bot picks: right with `BOT_ACCURACY`, otherwise a
 * random wrong option.
 */
export function botAnswer(
  question: { options: readonly unknown[]; answerIndex: number },
  random: () => number,
): number {
  const count = question.options.length;
  if (count <= 1 || random() < BOT_ACCURACY) return question.answerIndex;
  const wrong = Math.floor(random() * (count - 1));
  return wrong >= question.answerIndex ? wrong + 1 : wrong;
}

/** A random unused card for a bot's attack. */
export function botAttackCard(
  deck: readonly { copyId: string }[],
  used: readonly string[],
  random: () => number,
): string | null {
  const open = deck.filter((card) => !used.includes(card.copyId));
  if (open.length === 0) return null;
  return open[Math.floor(random() * open.length)]!.copyId;
}

/** `.invalid` addresses can never receive mail or match a sign-in. */
export function botEmail(username: string): string {
  return `${username.toLowerCase()}@players.wiki-decks.invalid`;
}

/** UTC day key, `YYYY-MM-DD`. */
/** Midnight UTC of `now`'s day: the bots' daily budget resets then. */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}
