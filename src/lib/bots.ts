/**
 * lib/bots.ts
 * ---------------------------------------------------------------------------
 * Players run by the game ("bots"), so the first players always find someone
 * to trade with and to battle. Pure module - no I/O - so every rule below is
 * unit-testable.
 *
 * ## Rules (do not loosen without the owner's say-so)
 *
 * - Generous, never competing with players. On a player's lot a bot never
 *   bids: it only buys it at the close, when no player bid on it, paying at
 *   least the seller's reserve. Bots do bid on other bots' lots, so the
 *   market is lively, but only on lots no player has bid on, and never above
 *   the fair price, so a player who wants a bot's card never pays more than
 *   about the fair price because of bots.
 * - Flagged, not labelled: bots carry `isBot` on their account, and the code
 *   tells them apart by that flag only. Their names are plain names: the
 *   "_PNJ" ending they first had was dropped at the owner's request. Players
 *   still cannot take a name ending in "PNJ" (`lib/username.ts`).
 * - Fair sellers. Bots list cards of every rarity from their own collection
 *   around each card's own value (`botCardValue`), which spreads within a
 *   range for its rarity, a little under it to open. A few bots
 *   start with an Ultra Rare or a Legendary, so the market shows every tier.
 * - Out of every ranking: the Hall of Fame, guild boards and weekly boards
 *   (`guildScoringDisabled`), the battle ladder (bot battles are unrated),
 *   monthly rewards. A player's purchase of a bot's lot counts in the market
 *   price history (`MarketSale`), which has no seller or buyer; sales between
 *   two bots and bots' last-call buys stay out, since the game set the price.
 * - No private messages: bots never send or take direct messages and never
 *   post in guild chat. They never start contact either, but they accept
 *   friend requests and battle challenges at once, and accept a player's
 *   trade offer only when it is fair to them (`botAcceptsTrade`).
 * - Battling: now and then two bots play a battle against each other
 *   (`botBattleDue`), unrated and unpaid, so the recent battles feed is
 *   never empty. Players only ever battle a bot when they ask to.
 * - Busy: they open a free booster now and then (never claiming a card's
 *   "first pulled" credit), list often and bid on each other's lots.
 * - No real money: bots never buy coins, packs or PRO.
 * - Bounded coins: a daily budget caps what bots spend on players' lots, and
 *   the daily routine tops each bot up to a floor and burns anything above a
 *   ceiling, so bots never pile up or flood coins.
 * - Disclosed: the game's help text says the game includes players it runs.
 */

import type { RarityTier } from '@/lib/scoring';
import { BOT_NAME_LABEL } from '@/lib/username';

/** Bots exist only while this is "1" (set per environment). */
export function botsEnabledFlag(value: string | undefined): boolean {
  return value === '1';
}

/**
 * The ending bot names first had ("_PNJ"). New bots no longer get it, and
 * the market routine strips it from older bots (`dropLegacyBotNames`).
 */
export const BOT_LEGACY_NAME_SUFFIX = `_${BOT_NAME_LABEL}`;

/** A bot's roster name: its name without the legacy ending, if it has it. */
export function botRosterName(username: string): string {
  return username.toLowerCase().endsWith(BOT_LEGACY_NAME_SUFFIX.toLowerCase())
    ? username.slice(0, -BOT_LEGACY_NAME_SUFFIX.length)
    : username;
}

/** The first bots, kept by name. */
const FIRST_BOTS = [
  'Marginalia',
  'FootnoteFox',
  'IbidAndCo',
  'Lumen_Ink',
  'TeaAndTrivia',
  'Cartographe',
  'SidebarSam',
  'NovaArchive',
];

const NAME_STARTS = [
  'Amber',
  'Brisk',
  'Cobalt',
  'Dusty',
  'Eager',
  'Fable',
  'Gilded',
  'Hazel',
  'Ivory',
  'Jolly',
  'Kindly',
  'Lucky',
  'Misty',
  'Noble',
  'Olive',
  'Plucky',
  'Quiet',
  'Rosy',
  'Sunny',
  'Tidy',
  'Witty',
  'Zesty',
  'Bright',
  'Clever',
  'Dapper',
];
const NAME_ENDS = [
  'Atlas',
  'Codex',
  'Folio',
  'Glossary',
  'Index',
  'Ledger',
  'Margin',
  'Quill',
  'Scroll',
  'Tome',
  'Verse',
  'Wren',
  'Almanac',
  'Digest',
  'Gazette',
  'Journal',
  'Lexicon',
  'Memo',
  'Primer',
  'Saga',
];

/**
 * The full roster: the first bots, then 500 names built from the two lists
 * above, in a fixed order, so every environment creates the same bots.
 * Each fits the player rules (letters, digits, `_`, at most 24 characters).
 */
export const BOT_ROSTER: readonly string[] = [
  ...FIRST_BOTS,
  ...NAME_ENDS.flatMap((end) => NAME_STARTS.map((start) => `${start}${end}`)),
];

/** Starter collection minted once when a bot is created. */
export const BOT_STARTER_CARDS: Readonly<Partial<Record<RarityTier, number>>> = {
  COMMON: 10,
  PC: 6,
  RARE: 3,
  SUPER_RARE: 1,
};

/**
 * Chance that a new bot also gets one card of these top tiers, so the
 * market now and then shows an Ultra Rare or a Legendary.
 */
export const BOT_TOP_CARD_CHANCES: Readonly<Partial<Record<RarityTier, number>>> = {
  ULTRA_RARE: 0.2,
  LEGENDARY: 0.04,
};

/** One new bot's starter collection: the fixed set plus any lucky top card. */
export function botStarterCards(random: () => number): Partial<Record<RarityTier, number>> {
  const cards: Partial<Record<RarityTier, number>> = { ...BOT_STARTER_CARDS };
  for (const [tier, chance] of Object.entries(BOT_TOP_CARD_CHANCES) as Array<
    [RarityTier, number]
  >) {
    if (random() < chance) cards[tier] = (cards[tier] ?? 0) + 1;
  }
  return cards;
}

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

/**
 * A card's own value spreads from this share to that share of its tier's
 * fair price, so two cards of one rarity rarely sell for the same price.
 */
export const BOT_VALUE_MIN_SHARE = 0.6;
export const BOT_VALUE_MAX_SHARE = 1.5;

/** A stable number in [0, 1) for a text (FNV-1a), the same on every run. */
function unitHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 0x1_0000_0000;
}

/**
 * The value bots give one card: a fixed point in its tier's range, so the
 * same card keeps about the same price from one listing to the next. Bots
 * never bid above it.
 */
export function botCardValue(tier: RarityTier, cardId: string): number {
  const share =
    BOT_VALUE_MIN_SHARE + (BOT_VALUE_MAX_SHARE - BOT_VALUE_MIN_SHARE) * unitHash(cardId);
  return Math.max(1, Math.round(botFairPrice(tier) * share));
}

/** A bot buys a lot only if its reserve is at most this many fair prices. */
export const BOT_BUY_CEILING_MULTIPLE = 2;
/** Most coins all bots together spend on players' lots per UTC day. */
export const BOT_DAILY_BUY_BUDGET = 5_000;
/** Most lots bots buy from one seller per UTC day. */
export const BOT_DAILY_BUYS_PER_SELLER = 3;

/** Daily routine keeps each bot's balance between these two. */
export const BOT_COIN_FLOOR = 1_500;
export const BOT_COIN_CEILING = 4_000;

/** Live listings each bot keeps, and how long one runs (a spread of hours). */
export const BOT_MAX_LISTINGS = 3;
export const BOT_LISTING_MIN_HOURS = 2;
export const BOT_LISTING_MAX_HOURS = 24;

/** Hours a new bot listing runs: spread out so lots keep closing. */
export function botListingHours(random: () => number): number {
  return (
    BOT_LISTING_MIN_HOURS +
    Math.floor(random() * (BOT_LISTING_MAX_HOURS - BOT_LISTING_MIN_HOURS + 1))
  );
}

/**
 * Market activity runs at most this often (on page views), and each run does
 * a small batch, so no single request carries much work.
 */
export const BOT_ACTIVITY_INTERVAL_MS = 2 * 60_000;
/** Bots created per run until the roster is complete. */
export const BOT_CREATE_BATCH = 40;
/** New bot listings per run. */
export const BOT_LISTINGS_PER_RUN = 30;
/** Bot bids on other bots' lots per run. */
export const BOT_BIDS_PER_RUN = 30;
/** Bots that open a standard booster per run. */
export const BOT_PACKS_PER_RUN = 6;
/** A bot stops opening packs once it holds this many cards. */
export const BOT_MAX_COLLECTION = 60;

/**
 * A bot accepts a player's trade offer only when what it gets is worth at
 * least this many times what it gives (cards at `botCardValue`, plus coins),
 * so trading with bots is fair but never a way to drain them.
 */
export const BOT_TRADE_MARGIN = 1.1;
/** Trades one bot accepts from one player per UTC day. */
export const BOT_DAILY_TRADES_PER_PLAYER = 3;

/** Whether a bot accepts a trade offer (see `BOT_TRADE_MARGIN`). */
export function botAcceptsTrade(input: {
  gives: readonly { rarity: RarityTier; cardId: string }[];
  gets: readonly { rarity: RarityTier; cardId: string }[];
  coinsOut: number;
  coinsIn: number;
  acceptedTodayFromPlayer: number;
}): boolean {
  if (input.acceptedTodayFromPlayer >= BOT_DAILY_TRADES_PER_PLAYER) return false;
  const worth = (cards: readonly { rarity: RarityTier; cardId: string }[]) =>
    cards.reduce((sum, card) => sum + botCardValue(card.rarity, card.cardId), 0);
  const give = worth(input.gives) + Math.max(0, input.coinsOut);
  const get = worth(input.gets) + Math.max(0, input.coinsIn);
  if (get <= 0) return false;
  return get >= give * BOT_TRADE_MARGIN;
}

/**
 * A bot's bid on another bot's lot, or null when it passes: the lowest
 * accepted bid plus a small random step, never above the card's value
 * (`botCardValue`).
 */
export function botBidAmount(value: number, minimum: number, random: () => number): number | null {
  if (!Number.isInteger(minimum) || minimum < 1 || minimum > value) return null;
  const step = Math.floor(random() * Math.max(1, Math.round(value * 0.05)));
  return Math.min(value, minimum + step);
}

/** Share of quiz answers a bot gets right when it defends. */
export const BOT_ACCURACY = 0.5;

/**
 * Chance that a market run (every `BOT_ACTIVITY_INTERVAL_MS`) also plays one
 * battle between two bots, so the recent battles feed shows play even when
 * no player is battling: about 7 an hour while the routine runs. Bot-only
 * battles pay nothing and never count on the ladder or any board.
 */
export const BOT_BATTLE_CHANCE = 0.25;

/** Whether this market run plays a battle between two bots. */
export function botBattleDue(random: () => number): boolean {
  return random() < BOT_BATTLE_CHANCE;
}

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

/**
 * Opening and buyout prices of a bot's own listing, around the card's value:
 * it opens at 75 to 95% of it and buys out at 115 to 140%, drawn anew for
 * each listing.
 */
export function botListingPrices(
  value: number,
  random: () => number,
): { startingBid: number; buyoutPrice: number } {
  const startingBid = Math.max(1, Math.round(value * (0.75 + 0.2 * random())));
  const buyoutPrice = Math.max(startingBid + 1, Math.round(value * (1.15 + 0.25 * random())));
  return { startingBid, buyoutPrice };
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
