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
 *   bids: it only buys it at the close, when no player bid on it, paying the
 *   card's own value, and passes if the seller asks for more. Bots do bid on
 *   other bots' lots, so the market is lively, but only on lots no player has
 *   bid on, and never above the fair price, so a player who wants a bot's
 *   card never pays more than about the fair price because of bots.
 * - Flagged, not labelled: bots carry `isBot` on their account, and the code
 *   tells them apart by that flag only. Their names are plain names: the
 *   "_PNJ" ending they first had was dropped at the owner's request. Players
 *   still cannot take a name ending in "PNJ" (`lib/username.ts`).
 * - Fair sellers. Bots list cards of every rarity from their own collection
 *   around each card's own value (`botCardValue`), which spreads within a
 *   range for its rarity, a little under it to open. A few bots
 *   start with an Ultra Rare or a Legendary, so the market shows every tier.
 * - A market worth browsing: about two thirds of the lots bots list are cards on
 *   well-known subjects (`isWellKnown`), most of them Super Rares, and the
 *   rest are ordinary cards of every price (`BOT_LISTING_MIX`), so a visitor
 *   recognises plenty of names and a new player still finds cheap lots. When
 *   no bot at hand holds a well-known card of the wanted tier, one gets it
 *   from the catalogue, like a card out of a pack. Prices do not change.
 * - Out of every ranking: the Hall of Fame, guild boards and weekly boards
 *   (`guildScoringDisabled`), the battle ladder (bot battles are unrated),
 *   monthly rewards. A player's purchase of a bot's lot counts in the market
 *   price history (`MarketSale`), which has no seller or buyer; sales between
 *   two bots and bots' last-call buys stay out, since the game set the price.
 * - No private messages: bots never send or take direct messages and never
 *   post in guild chat. They never start contact either, but they accept
 *   friend requests and battle challenges at once, and accept a player's
 *   trade offer only when it is fair to them and asks for no coins
 *   (`botAcceptsTrade`).
 * - Battling: now and then two bots play a battle against each other
 *   (`botBattleDue`), unrated and unpaid, and left out of the recent battles
 *   feed. Players only ever battle a bot when they ask to.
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

/** Most coins all bots together spend on players' lots per UTC day. */
export const BOT_DAILY_BUY_BUDGET = 5_000;
/** Most lots bots buy from one seller per UTC day. */
export const BOT_DAILY_BUYS_PER_SELLER = 3;

/** Daily routine keeps each bot's balance between these two. */
export const BOT_COIN_FLOOR = 1_500;
export const BOT_COIN_CEILING = 4_000;

/**
 * Live listings each bot keeps, and how long one runs. The daily round runs
 * once a day, so a lot lasts at least a day and the market is never empty.
 */
export const BOT_MAX_LISTINGS = 3;
export const BOT_LISTING_MIN_HOURS = 24;
export const BOT_LISTING_MAX_HOURS = 72;

/**
 * Hours a new bot listing runs, to the second: lots opened in one round would
 * otherwise all close at the same moment, and show the same countdown.
 */
export function botListingHours(random: () => number): number {
  const spread = (BOT_LISTING_MAX_HOURS - BOT_LISTING_MIN_HOURS) * 3_600;
  return BOT_LISTING_MIN_HOURS + Math.floor(random() * spread) / 3_600;
}

/** Market activity on page views runs at most this often. */
export const BOT_ACTIVITY_INTERVAL_MS = 2 * 60_000;

/** The most one round of market activity does. */
export interface BotRound {
  /** Bots created until the roster is complete, at most 40 per transaction. */
  create: number;
  /** New lots. */
  listings: number;
  /**
   * No new lot once all bots together have this many open. The Auction House
   * ranks the 2,000 lots it reads, players' lots first, so keep it well under.
   */
  liveLots: number;
  /** Bids on other bots' lots. */
  bids: number;
  /** Bots that open a standard booster. */
  packs: number;
}
export const BOT_CREATE_BATCH = 40;

/** On page views: small, since it follows a player's request. */
export const BOT_VISIT_ROUND: BotRound = {
  create: 40,
  listings: 20,
  liveLots: 1_200,
  bids: 60,
  packs: 6,
};
/**
 * Once a day, from the cron: refills the market (a lot runs 48 hours on
 * average, so about 500 close a day) even when nobody visits. It leaves room
 * for new lots and bids while players are looking.
 */
export const BOT_DAILY_ROUND: BotRound = {
  create: 400,
  listings: 800,
  liveLots: 900,
  bids: 500,
  packs: 60,
};

/** New lots a round may open, given how many bot lots are open. */
export function botListingsWanted(round: BotRound, live: number): number {
  return Math.max(0, Math.min(round.listings, round.liveLots - live));
}

/** A bot stops opening packs once it holds this many cards. */
export const BOT_MAX_COLLECTION = 60;

/**
 * A bot accepts a player's trade offer only when what it gets is worth at
 * least this many times what it gives (cards at `botCardValue`, plus coins),
 * so trading with bots is fair but never a way to drain them. It never pays
 * coins: bots buy at auction instead, within `BOT_DAILY_BUY_BUDGET`.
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
  if (input.coinsOut > 0) return false;
  const worth = (cards: readonly { rarity: RarityTier; cardId: string }[]) =>
    cards.reduce((sum, card) => sum + botCardValue(card.rarity, card.cardId), 0);
  const give = worth(input.gives);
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
 * battle between two bots, about 7 an hour while the routine runs. The recent
 * battles feed leaves these out (`lib/server/recent-battles.ts`). Bot-only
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
 * It pays the card's own value (`botCardValue`), the most a bot's own lot of
 * that card reaches, and passes when the seller asks for more: one price per
 * rarity let players buy a low-value card from a bot and sell it back dearer.
 */
export function botLastCallPrice(input: {
  rarity: RarityTier;
  cardId: string;
  startingBid: number;
  spentToday: number;
  boughtFromSellerToday: number;
}): number | null {
  const price = botCardValue(input.rarity, input.cardId);
  if (!Number.isInteger(input.startingBid) || input.startingBid < 1) return null;
  if (input.startingBid > price) return null;
  if (input.boughtFromSellerToday >= BOT_DAILY_BUYS_PER_SELLER) return null;
  if (input.spentToday + price > BOT_DAILY_BUY_BUDGET) return null;
  return price;
}

/**
 * Opening price of a bot's own listing: 75 to 95% of the card's value, drawn
 * anew for each listing. Bot lots have no Buy now price, like every lot.
 */
export function botListingPrices(value: number, random: () => number): { startingBid: number } {
  const startingBid = Math.max(1, Math.round(value * (0.75 + 0.2 * random())));
  return { startingBid };
}

/** Monthly views a card needs to count as well known. */
export const WELL_KNOWN_MIN_VIEWS = 15_000;
/** The same for a living person, whose views are often a week's news. */
export const WELL_KNOWN_LIVING_MIN_VIEWS = 50_000;
/** Marks a living person in a card's one-line description: "(born 1980)". */
export const WELL_KNOWN_LIVING_MARK = '\\(born ';
/** Article length (bytes) a well-known card needs, per tier. */
export const WELL_KNOWN_MIN_BYTES: Readonly<Partial<Record<RarityTier, number>>> = {
  SUPER_RARE: 50_000,
  ULTRA_RARE: 40_000,
  LEGENDARY: 40_000,
};
/** Titles nobody would call a subject they know: lists, "2026 X election", "X season 8". */
export const WELL_KNOWN_TITLE_SKIP = '^(List of|Lists of|[0-9]{4})|season [0-9]+$';

/**
 * Whether many visitors would recognise a card's subject. Views alone also
 * catch a week's news or a minor name; a long article on top of them means
 * people have written about the subject for years. The same rule is written
 * in SQL in `drawWellKnownCards` (`lib/server/bots.ts`).
 */
export function isWellKnown(card: {
  rarity: RarityTier;
  pageviews: number;
  articleBytes: number | null;
  title: string;
  snippet: string;
}): boolean {
  const minBytes = WELL_KNOWN_MIN_BYTES[card.rarity];
  if (minBytes === undefined) return false;
  const living = new RegExp(WELL_KNOWN_LIVING_MARK).test(card.snippet);
  const minViews = living ? WELL_KNOWN_LIVING_MIN_VIEWS : WELL_KNOWN_MIN_VIEWS;
  if ((card.articleBytes ?? 0) < minBytes || card.pageviews < minViews) return false;
  return !new RegExp(WELL_KNOWN_TITLE_SKIP).test(card.title);
}

/** One kind of lot bots list: a tier, and whether it must be well known. */
export interface BotListingKind {
  tier: RarityTier;
  known: boolean;
}

/**
 * What bots list, as shares of their new lots (they sum to 1). The owner
 * asked for a large share of well-known cards, but of every rarity: a market
 * of only Ultra Rares and Legendaries would look odd.
 */
export const BOT_LISTING_MIX: readonly (BotListingKind & { share: number })[] = [
  { tier: 'LEGENDARY', known: true, share: 0.03 },
  { tier: 'ULTRA_RARE', known: true, share: 0.12 },
  { tier: 'SUPER_RARE', known: true, share: 0.49 },
  { tier: 'RARE', known: false, share: 0.13 },
  { tier: 'PC', known: false, share: 0.12 },
  { tier: 'COMMON', known: false, share: 0.11 },
];

/** The kind of one new lot, drawn from `BOT_LISTING_MIX`. */
export function botListingKind(random: () => number): BotListingKind {
  let roll = random();
  for (const { tier, known, share } of BOT_LISTING_MIX) {
    if (roll < share) return { tier, known };
    roll -= share;
  }
  const last = BOT_LISTING_MIX[BOT_LISTING_MIX.length - 1]!;
  return { tier: last.tier, known: last.known };
}

/** A copy a bot could list now. */
export interface BotSellableCopy extends BotListingKind {
  copyId: string;
  cardId: string;
}

/** One planned lot: a copy the bot holds, or a well-known card it must get. */
export interface BotListingPlan {
  botId: string;
  copy: BotSellableCopy | null;
  kind: BotListingKind;
}

/**
 * Shares the wanted kinds out between the sellers, one lot each. Kinds are
 * served in the order of `BOT_LISTING_MIX`, rarest first, and each goes to a
 * seller that already holds such a card, so few new cards are needed. A
 * well-known kind nobody holds is planned with no copy (the caller draws the
 * card); an ordinary one falls back to any ordinary copy, or is dropped.
 */
export function planBotListings(
  sellers: readonly { botId: string; copies: readonly BotSellableCopy[] }[],
  wanted: readonly BotListingKind[],
  random: () => number,
): BotListingPlan[] {
  const free = [...sellers];
  const plans: BotListingPlan[] = [];
  const unmet: BotListingKind[] = [];
  const assign = (kind: BotListingKind, fits: (copy: BotSellableCopy) => boolean): boolean => {
    const index = free.findIndex((seller) => seller.copies.some(fits));
    if (index < 0) return false;
    const [seller] = free.splice(index, 1);
    const copies = seller!.copies.filter(fits);
    const copy = copies[Math.floor(random() * copies.length)]!;
    plans.push({ botId: seller!.botId, copy, kind });
    return true;
  };
  const order = (kind: BotListingKind) =>
    BOT_LISTING_MIX.findIndex((entry) => entry.tier === kind.tier && entry.known === kind.known);
  for (const kind of [...wanted].sort((a, b) => order(a) - order(b))) {
    const exact = (copy: BotSellableCopy) => copy.tier === kind.tier && copy.known === kind.known;
    if (!assign(kind, exact)) unmet.push(kind);
  }
  for (const kind of unmet) {
    if (!kind.known) {
      assign(kind, (copy) => !copy.known);
      continue;
    }
    const seller = free.pop();
    if (seller) plans.push({ botId: seller.botId, copy: null, kind });
  }
  return plans;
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

/** Midnight UTC of `now`'s day: the bots' daily budget resets then. */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** UTC day key, `YYYY-MM-DD`. */
export function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * `bot_ticks` key of a day's market round. The column holds 10 characters, and
 * the plain day is the daily routine's key.
 */
export function botMarketKey(now: Date): string {
  return `m${utcDayKey(now).replaceAll('-', '')}`;
}
