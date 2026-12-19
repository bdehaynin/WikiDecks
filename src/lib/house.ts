/**
 * lib/house.ts
 * ---------------------------------------------------------------------------
 * Game-run ("house") accounts: the WikiDecks Guides account that runs the
 * starter guild, Newcomers' Lodge.
 *
 * ## Honesty rules (do not loosen without the owner's say-so)
 *
 * - House accounts are labelled as run by the game wherever they appear and
 *   never pose as players: no sign-in, no friend requests, no trades, no DMs.
 * - The game does not sell cards to players: trading stays between players.
 * - House accounts and the starter guild stay out of every ranking.
 */

export const HOUSE_GUIDES_ID = 'house_guides';
export const STARTER_GUILD_ID = 'house_starter_guild';

/** Short label shown next to every house account and guild. */
export const HOUSE_LABEL = 'Run by the game';

/** A house account or a player run by the game: shown with `HOUSE_LABEL`. */
export function isRunByGame(user: { id: string; isBot?: boolean | null }): boolean {
  return user.id === HOUSE_GUIDES_ID || user.isBot === true;
}
