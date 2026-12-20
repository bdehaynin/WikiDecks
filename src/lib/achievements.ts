/**
 * lib/achievements.ts
 * ---------------------------------------------------------------------------
 * The achievement catalogue: stable codes plus display metadata, categories,
 * Wikicoin rewards and progress targets.
 *
 * Pure module - no I/O. The codes are the contract: `Achievement.code` is
 * unique in the database and the award helper upserts catalogue rows by code,
 * so renaming a code would orphan existing unlocks. Add codes freely; never
 * repurpose one.
 *
 * ## WikiCoins
 *
 * Every achievement pays WikiCoins (the coin balance) once, when the player
 * claims it. Guild codes have no target: an event (founding, joining,
 * chatting) writes their unlock row, and the player claims it like any other.
 *
 * ## Spec adaptations
 *
 * Three WikiMasters criteria cannot exist verbatim in this engine and are
 * recalibrated with the same intent (documented per code):
 * - `CATEGORY_HOARDER`: one copy per card is schema-enforced, so "5 copies
 *   of 1 card" became five cards sharing one collection.
 * - `FULL_LADDER`: no showcase feature exists, so "full showcase display"
 *   became owning every rung of the six-tier ladder.
 * - `GOD_ATK` / `GOD_DEF`: stats cap at ATK 999 / DEF 250, so the
 *   unattainable 15,000 lines became top-decile god rolls (900 / 225).
 */

export type AchievementCategory =
  'collection' | 'trading' | 'battles' | 'auctions' | 'wealth' | 'guild';

export const ACHIEVEMENT_CATEGORIES: ReadonlyArray<{
  id: AchievementCategory;
  label: string;
}> = [
  { id: 'collection', label: 'Collection & Discovery' },
  { id: 'trading', label: 'Trading' },
  { id: 'battles', label: 'Battles' },
  { id: 'auctions', label: 'Auctions' },
  { id: 'wealth', label: 'Wealth' },
  { id: 'guild', label: 'Guilds' },
] as const;

export interface AchievementDefinition {
  code: string;
  name: string;
  description: string;
  category: AchievementCategory;
  /** WikiCoins paid on claim. */
  rewardWB: number;
  /** Progress denominator. Null = event-driven, no bar. */
  target: number | null;
  /** Tiered line this code belongs to (the page shows one tier at a time). */
  series: string | null;
  /** Where the player goes to make progress. */
  href: string;
}

type RawDefinition = Omit<AchievementDefinition, 'series' | 'href'>;

function def(
  code: string,
  name: string,
  description: string,
  category: AchievementCategory,
  rewardWB: number,
  target: number | null,
): RawDefinition {
  return { code, name, description, category, rewardWB, target };
}

/** Tiered lines, lowest tier first. */
export const ACHIEVEMENT_SERIES: Readonly<Record<string, readonly string[]>> = {
  collector: [
    'COLLECT_50',
    'COLLECT_100',
    'COLLECT_250',
    'COLLECT_500',
    'COLLECT_1000',
    'COLLECT_2500',
    'COLLECT_5000',
    'COLLECT_10000',
    'COLLECT_30000',
    'COLLECT_50000',
    'COLLECT_100000',
  ],
  super_rare: ['FIRST_SUPER_RARE', 'TEN_SUPER_RARE'],
  ultra_rare: ['FIRST_ULTRA_RARE', 'TEN_ULTRA_RARE'],
  legendary: ['FIRST_LEGENDARY', 'FIVE_LEGENDARY', 'TEN_LEGENDARY', 'FORTY_LEGENDARY'],
  trades: ['TRADES_1', 'TRADES_5', 'TRADES_25', 'TRADES_100'],
  wins: ['WINS_5', 'WINS_10', 'WINS_25', 'WINS_50', 'WINS_100'],
  streak: ['STREAK_3', 'STREAK_5', 'STREAK_10'],
  sales: ['SALES_3', 'SALES_10', 'SALES_50', 'SALES_100'],
  auction_wins: ['AUCTION_WINS_5', 'AUCTION_WINS_25', 'AUCTION_WINS_75'],
};

const HREF_BY_CATEGORY: Record<AchievementCategory, string> = {
  collection: '/pack',
  trading: '/trades',
  battles: '/battle',
  auctions: '/auctions',
  wealth: '/battle',
  guild: '/guilds',
};

const HREF_BY_CODE: Partial<Record<string, string>> = {
  TEN_FAVORITES: '/collection',
  SALES_3: '/collection',
  SALES_10: '/collection',
  SALES_50: '/collection',
  SALES_100: '/collection',
  SELL_LEGENDARY: '/collection',
};

const SERIES_BY_CODE = new Map(
  Object.entries(ACHIEVEMENT_SERIES).flatMap(([series, codes]) =>
    codes.map((code) => [code, series] as const),
  ),
);

function finish(raw: RawDefinition): AchievementDefinition {
  return {
    ...raw,
    series: SERIES_BY_CODE.get(raw.code) ?? null,
    href: HREF_BY_CODE[raw.code] ?? HREF_BY_CATEGORY[raw.category],
  };
}

const RAW_ACHIEVEMENTS: readonly RawDefinition[] = [
  // ------------------------------------------------------------ Collection
  def('FIRST_SUPER_RARE', 'Super Find', 'Pull your first Super Rare card.', 'collection', 25, 1),
  def('FIRST_ULTRA_RARE', 'Ultra Lucky', 'Pull your first Ultra Rare card.', 'collection', 25, 1),
  def('FIRST_LEGENDARY', 'Legendary!', 'Pull your first Legendary card.', 'collection', 75, 1),
  def('FIRST_DUPLICATE', 'Double Take', 'Hold two copies of one card.', 'collection', 75, 1),
  def('TEN_FAVORITES', 'Personal Selection', 'Mark 10 cards as favorites.', 'collection', 25, 10),
  def('CATEGORY_HOARDER', 'Stockpiler', 'Own 5 cards sharing a category.', 'collection', 50, 5),
  def('FULL_LADDER', 'Showcase', 'Own at least one card of every rarity.', 'collection', 25, 6),
  def('COLLECT_50', 'Collector I', 'Own 50 cards.', 'collection', 25, 50),
  def('COLLECT_100', 'Collector II', 'Own 100 cards.', 'collection', 50, 100),
  def('COLLECT_250', 'Collector III', 'Own 250 cards.', 'collection', 100, 250),
  def('COLLECT_500', 'Collector IV', 'Own 500 cards.', 'collection', 150, 500),
  def('COLLECT_1000', 'Collector V', 'Own 1,000 cards.', 'collection', 250, 1000),
  def('COLLECT_2500', 'Archivist I', 'Own 2,500 cards.', 'collection', 400, 2500),
  def('COLLECT_5000', 'Archivist II', 'Own 5,000 cards.', 'collection', 600, 5000),
  def('COLLECT_10000', 'Archivist III', 'Own 10,000 cards.', 'collection', 800, 10000),
  def('COLLECT_30000', 'Librarian I', 'Own 30,000 cards.', 'collection', 1000, 30000),
  def('COLLECT_50000', 'Librarian II', 'Own 50,000 cards.', 'collection', 2000, 50000),
  def('COLLECT_100000', 'Living Dex', 'Own 100,000 cards.', 'collection', 3000, 100000),
  def('TEN_SUPER_RARE', 'Super Set', 'Own 10 Super Rare cards.', 'collection', 50, 10),
  def('TEN_ULTRA_RARE', 'Ultra Set', 'Own 10 Ultra Rare cards.', 'collection', 100, 10),
  def('FIVE_LEGENDARY', 'Mythic Row', 'Own 5 Legendary cards.', 'collection', 250, 5),
  def('TEN_LEGENDARY', 'Mythic Vault', 'Own 10 Legendary cards.', 'collection', 500, 10),
  def('FORTY_LEGENDARY', 'Pantheon', 'Own 40 Legendary cards.', 'collection', 1500, 40),
  def('GOD_ATK', "Titan's Strike", 'Own a card with at least 900 ATK.', 'collection', 75, 1),
  def('GOD_DEF', 'Immovable Object', 'Own a card with at least 225 DEF.', 'collection', 75, 1),
  // --------------------------------------------------------------- Trading
  // TRADES_10, TRADES_50, TRADES_300, HAGGLER_50 and WALK_AWAY_75 were
  // retired on 2026-12-20 before anyone earned them. Never reuse those codes.
  def('TRADES_1', 'First Trade', 'Complete a trade with a friend.', 'trading', 25, 1),
  def('TRADES_5', 'First Deals', 'Complete 5 trades.', 'trading', 35, 5),
  def('TRADES_25', 'Deal Maker', 'Complete 25 trades.', 'trading', 100, 25),
  def('TRADES_100', 'Merchant', 'Complete 100 trades.', 'trading', 150, 100),
  // --------------------------------------------------------------- Battles
  def('WINS_5', 'Duelist', 'Win 5 battles.', 'battles', 50, 5),
  def('WINS_10', 'Veteran', 'Win 10 battles.', 'battles', 100, 10),
  def('WINS_25', 'Champion', 'Win 25 battles.', 'battles', 200, 25),
  def('WINS_50', 'Warlord', 'Win 50 battles.', 'battles', 500, 50),
  def('WINS_100', 'Living Legend', 'Win 100 battles.', 'battles', 750, 100),
  def('STREAK_3', 'Hot Streak', 'Win 3 battles in a row.', 'battles', 100, 3),
  def('STREAK_5', 'Unstoppable', 'Win 5 battles in a row.', 'battles', 150, 5),
  def('STREAK_10', 'Mythic Run', 'Win 10 battles in a row.', 'battles', 300, 10),
  // --------------------------------------------------------------- Auctions
  def('SALES_3', 'Stall Holder', 'Sell 3 cards at auction.', 'auctions', 50, 3),
  def('SALES_10', 'Auctioneer', 'Sell 10 cards at auction.', 'auctions', 80, 10),
  def('SALES_50', 'House Favorite', 'Sell 50 cards at auction.', 'auctions', 200, 50),
  def('SALES_100', 'The House', 'Sell 100 cards at auction.', 'auctions', 500, 100),
  def('AUCTION_WINS_5', 'Bidder', 'Win 5 auctions.', 'auctions', 50, 5),
  def('AUCTION_WINS_25', 'Collector Bidder', 'Win 25 auctions.', 'auctions', 150, 25),
  def('AUCTION_WINS_75', 'Gavel Master', 'Win 75 auctions.', 'auctions', 750, 75),
  def('SELL_LEGENDARY', 'Luxury Seller', 'Sell a Legendary at auction.', 'auctions', 50, 1),
  def('WIN_LEGENDARY', 'Luxury Buyer', 'Win a Legendary at auction.', 'auctions', 50, 1),
  def(
    'WIN_OVER_5X',
    'Multiplier',
    'Win an auction for more than 5× its starting bid.',
    'auctions',
    100,
    1,
  ),
  // ----------------------------------------------------------------- Wealth
  def('WEALTH_3000', 'Treasury', 'Hold 3,000 WikiCoins at once.', 'wealth', 150, 3000),
  // ------------------------------------------------------------------ Guild
  def('GUILD_FOUNDER', 'Guild Founder', 'Create a guild.', 'guild', 25, null),
  def('GUILD_MEMBER', 'Team Player', 'Join a guild.', 'guild', 25, null),
  def('GUILD_VOICE', 'Guild Voice', 'Send a message in guild chat.', 'guild', 25, null),
  def(
    'GUILD_VETERAN',
    'Guild Veteran',
    'Join a guild with at least five members.',
    'guild',
    25,
    null,
  ),
];

export const ACHIEVEMENTS: readonly AchievementDefinition[] = RAW_ACHIEVEMENTS.map(finish);

/** Codes earnable through the current routes (all of them, for now). */
export const ACHIEVEMENT_CODES = ACHIEVEMENTS.map((entry) => entry.code);

export function achievementByCode(code: string): AchievementDefinition | null {
  return ACHIEVEMENTS.find((entry) => entry.code === code) ?? null;
}

/** Claimable codes: every code that pays WikiCoins (all of them since 2026-12-20). */
export function claimableAchievements(): AchievementDefinition[] {
  return ACHIEVEMENTS.filter((entry) => entry.rewardWB > 0);
}
