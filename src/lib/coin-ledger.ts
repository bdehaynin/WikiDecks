/**
 * lib/coin-ledger.ts
 * ---------------------------------------------------------------------------
 * Why a player's WikiCoins move. The database records every change of a balance
 * by itself (`CoinMovement`); code that moves coins only names the reason, in
 * the same update: `data: { coins: { increment }, coinReason: coinReason('trade', id) }`.
 */

export const COIN_REASONS = {
  opening: 'Balance when the record began',
  coins_bought: 'WikiCoins bought',
  payment_reversed: 'Payment refunded or disputed',
  pack: 'Pack opened',
  pack_refund: 'Pack refunded',
  monthly_pack: 'Monthly pack opened',
  themed_pack: 'Themed pack opened',
  cosmetic: 'Cosmetic bought',
  showcase_theme: 'Showcase theme bought',
  guild_founded: 'Guild founded',
  recycle: 'Cards recycled',
  trade: 'Trade',
  auction_bid: 'Auction bid',
  auction_refund: 'Auction bid returned',
  auction_buyout: 'Auction bought out',
  auction_sale: 'Auction sale',
  battle: 'Battle reward',
  daily_reward: 'Daily reward',
  weekly_quest: 'Weekly quest',
  first_steps: 'First steps',
  achievement: 'Achievement',
  collection_set: 'Collection reward',
  theme_album: 'Theme album reward',
  guild_chest: 'Guild chest',
  guild_weekly: 'Weekly guild prize',
} as const;

export type CoinReason = keyof typeof COIN_REASONS;

/** The note the database reads and files with the movement. `ref` says which lot, trade... */
export function coinReason(reason: Exclude<CoinReason, 'opening'>, ref?: string): string {
  return ref ? `${reason}:${ref}` : reason;
}

/** What the owner reads. A movement nobody named still shows, so it can be fixed. */
export function coinReasonLabel(reason: string): string {
  return Object.hasOwn(COIN_REASONS, reason)
    ? COIN_REASONS[reason as CoinReason]
    : 'No reason given';
}
