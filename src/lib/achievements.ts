/**
 * lib/achievements.ts
 * ---------------------------------------------------------------------------
 * The achievement catalogue: stable codes plus display metadata, categories,
 * WikiBidous rewards and progress targets.
 *
 * Pure module — no I/O. The codes are the contract: `Achievement.code` is
 * unique in the database and the award helper upserts catalogue rows by code,
 * so renaming a code would orphan existing unlocks. Add codes freely; never
 * repurpose one.
 *
 * ## WikiBidous (WB)
 *
 * Rewards pay in coins — WikiBidous *is* the coin balance's display name, so
 * `rewardWB` credits straight onto `User.coins` at claim time. Guild codes
 * predate rewards (`rewardWB: 0`) and are awarded by events, never claimed.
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
 * - `HAGGLER_50`: no counter-offer flow exists yet; the code ships with a
 *   target of 50 and zero progress until it lands.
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
  /** WikiBidous (coins) paid on claim. Zero means event-awarded, not claimed. */
  rewardWB: number;
  /** Progress denominator. Null = boolean/event-driven, no bar. */
  target: number | null;
}

function def(
  code: string,
  name: string,
  description: string,
  category: AchievementCategory,
  rewardWB: number,
  target: number | null,
): AchievementDefinition {
  return { code, name, description, category, rewardWB, target };
}

export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  // ------------------------------------------------------------ Collection
  def('FIRST_SUPER_RARE', 'Super Find', 'Pull your first Super Rare card.', 'collection', 10, 1),
  def('FIRST_ULTRA_RARE', 'Ultra Lucky', 'Pull your first Ultra Rare card.', 'collection', 25, 1),
  def('FIRST_LEGENDARY', 'Legendary!', 'Pull your first Legendary card.', 'collection', 75, 1),
  def(
    'FIRST_DUPLICATE',
    'Double Take',
    'Roll a card you already own in a paid booster.',
    'collection',
    75,
    1,
  ),
  def('TEN_FAVORITES', 'Personal Selection', 'Star 10 cards as favourites.', 'collection', 25, 10),
  def(
    'CATEGORY_HOARDER',
    'Stockpiler',
    'Hold 5 cards sharing one collection. (Recalibrated: the schema allows one copy per card.)',
    'collection',
    500,
    5,
  ),
  def(
    'FULL_LADDER',
    'Showcase',
    'Own every rung of the rarity ladder, Common to Legendary.',
    'collection',
    25,
    6,
  ),
  def('COLLECT_50', 'Collector I', 'Own 50 cards.', 'collection', 10, 50),
  def('COLLECT_100', 'Collector II', 'Own 100 cards.', 'collection', 15, 100),
  def('COLLECT_250', 'Collector III', 'Own 250 cards.', 'collection', 25, 250),
  def('COLLECT_500', 'Collector IV', 'Own 500 cards.', 'collection', 40, 500),
  def('COLLECT_1000', 'Collector V', 'Own 1,000 cards.', 'collection', 50, 1000),
  def('COLLECT_2500', 'Archivist I', 'Own 2,500 cards.', 'collection', 150, 2500),
  def('COLLECT_5000', 'Archivist II', 'Own 5,000 cards.', 'collection', 250, 5000),
  def('COLLECT_10000', 'Archivist III', 'Own 10,000 cards.', 'collection', 500, 10000),
  def('COLLECT_30000', 'Librarian I', 'Own 30,000 cards.', 'collection', 1000, 30000),
  def('COLLECT_50000', 'Librarian II', 'Own 50,000 cards.', 'collection', 2000, 50000),
  def('COLLECT_100000', 'Living Dex', 'Own 100,000 cards.', 'collection', 3000, 100000),
  def('TEN_SUPER_RARE', 'Super Set', 'Own 10 Super Rare cards.', 'collection', 50, 10),
  def('TEN_ULTRA_RARE', 'Ultra Set', 'Own 10 Ultra Rare cards.', 'collection', 100, 10),
  def('FIVE_LEGENDARY', 'Mythic Row', 'Own 5 Legendary cards.', 'collection', 250, 5),
  def('TEN_LEGENDARY', 'Mythic Vault', 'Own 10 Legendary cards.', 'collection', 500, 10),
  def('FORTY_LEGENDARY', 'Pantheon', 'Own 40 Legendary cards.', 'collection', 1500, 40),
  def(
    'GOD_ATK',
    "Titan's Strike",
    'Own a card with 900+ ATK. (Recalibrated: stats cap at 999.)',
    'collection',
    75,
    1,
  ),
  def(
    'GOD_DEF',
    'Immovable Object',
    'Own a card with 225+ DEF. (Recalibrated: stats cap at 250.)',
    'collection',
    75,
    1,
  ),
  // --------------------------------------------------------------- Trading
  def('TRADES_5', 'First Deals', 'Conclude 5 trades.', 'trading', 35, 5),
  def('TRADES_10', 'Deal Maker', 'Conclude 10 trades.', 'trading', 75, 10),
  def('TRADES_50', 'Broker', 'Conclude 50 trades.', 'trading', 100, 50),
  def('TRADES_100', 'Merchant', 'Conclude 100 trades.', 'trading', 150, 100),
  def('TRADES_300', 'Magnate', 'Conclude 300 trades.', 'trading', 500, 300),
  def(
    'HAGGLER_50',
    'Haggler',
    'Send 50 counter-offers. (Unlocks when counter-offers ship.)',
    'trading',
    100,
    50,
  ),
  def('WALK_AWAY_75', 'Walking Away', 'Be party to 75 refused trades.', 'trading', 100, 75),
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
  def('SALES_3', 'Stall Holder', 'Sell 3 auctions.', 'auctions', 50, 3),
  def('SALES_10', 'Auctioneer', 'Sell 10 auctions.', 'auctions', 80, 10),
  def('SALES_50', 'House Favourite', 'Sell 50 auctions.', 'auctions', 200, 50),
  def('SALES_100', 'The House', 'Sell 100 auctions.', 'auctions', 500, 100),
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
  def('WEALTH_3000', 'Treasury', 'Hold 3,000 WikiBidous at once.', 'wealth', 150, 3000),
  // ------------------------------------------------------------------ Guild
  def(
    'GUILD_FOUNDER',
    'Guild Founder',
    'Founded a guild and took command as its first leader.',
    'guild',
    0,
    null,
  ),
  def('GUILD_MEMBER', 'Team Player', 'Joined a guild.', 'guild', 0, null),
  def('GUILD_VOICE', 'Guild Voice', 'Sent a first message in the guild chat.', 'guild', 0, null),
  def(
    'GUILD_VETERAN',
    'Guild Veteran',
    'Belonged to a guild of five or more members.',
    'guild',
    0,
    null,
  ),
];

/** Codes earnable through the current routes (all of them, for now). */
export const ACHIEVEMENT_CODES = ACHIEVEMENTS.map((entry) => entry.code);

export function achievementByCode(code: string): AchievementDefinition | null {
  return ACHIEVEMENTS.find((entry) => entry.code === code) ?? null;
}

/** Claimable codes: reward-bearing and progress-checked (never the event guild set). */
export function claimableAchievements(): AchievementDefinition[] {
  return ACHIEVEMENTS.filter((entry) => entry.rewardWB > 0);
}
