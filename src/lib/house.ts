/**
 * lib/house.ts
 * ---------------------------------------------------------------------------
 * Game-run ("house") accounts: Quill the Merchant and the starter guild.
 *
 * Pure module - no I/O - so the listing rules are unit-testable and the
 * client can show players the exact same table the server prices from.
 *
 * ## Honesty rules (do not loosen without the owner's say-so)
 *
 * - House accounts are labelled as run by the game wherever they appear and
 *   never pose as players: no sign-in, no friend requests, no trades, no DMs.
 * - Quill never bids, on its own lots or anyone else's. Final prices come
 *   from players' bids only.
 * - Opening prices follow the fixed table below, shown on the auction page.
 * - House sales do not feed the market price history (`MarketSale`), which
 *   stays a record of player-to-player sales.
 * - House accounts and the starter guild stay out of every ranking.
 */

import type { RarityTier } from '@/lib/scoring';

export const HOUSE_MERCHANT_ID = 'house_merchant';
export const HOUSE_MERCHANT_NAME = 'Quill the Merchant';
export const HOUSE_GUIDES_ID = 'house_guides';
export const STARTER_GUILD_ID = 'house_starter_guild';

/** Short label shown next to every house account, lot and guild. */
export const HOUSE_LABEL = 'Run by the game';

/**
 * Opening price per rarity, in WikiCoins. Deliberately modest (a Starter
 * Folio card averages 50 coins) so lots are within reach of free-booster
 * players; bidding decides the rest. Legendary and Common are never listed:
 * legendaries stay pack-only so house lots never flood their market.
 */
export const HOUSE_OPENING_PRICES: Readonly<Partial<Record<RarityTier, number>>> = {
  PC: 20,
  RARE: 50,
  SUPER_RARE: 120,
  ULTRA_RARE: 300,
};

/** Rarities listed every day, plus one Ultra Rare on Sundays (UTC). */
export function houseLotRarities(now: Date): RarityTier[] {
  const daily: RarityTier[] = ['PC', 'RARE', 'SUPER_RARE'];
  return now.getUTCDay() === 0 ? [...daily, 'ULTRA_RARE'] : daily;
}

export function houseOpeningPrice(tier: RarityTier): number | null {
  return HOUSE_OPENING_PRICES[tier] ?? null;
}

/** Start of the UTC day containing `now`. */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Lots close at 23:30 UTC on the day they are listed, so the daily 00:00 UTC
 * settlement tick always finds them due (the snipe window can push a close
 * back by a minute or two, never past midnight).
 */
export function houseLotExpiry(now: Date): Date {
  const close = new Date(utcDayStart(now).getTime() + (23 * 60 + 30) * 60_000);
  return close.getTime() > now.getTime() + 60 * 60_000
    ? close
    : new Date(close.getTime() + 24 * 3_600_000);
}
