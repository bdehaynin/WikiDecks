/**
 * lib/battle-rating.ts
 * ---------------------------------------------------------------------------
 * Ranked Wiki Battle ladder: Elo ratings in monthly seasons.
 *
 * - Every completed Wiki Battle with at least one attack is rated. A forfeit
 *   before the first attack is not (it pays no coins either).
 * - Seasons are calendar months in UTC ("2026-12"). A player's first rated
 *   battle of a season starts them at their last season's rating pulled
 *   halfway back to 1000, so the top stays recognisable but can be caught.
 * - The same two players count for rating at most RATED_GAMES_PER_PAIR
 *   times a season, so friends cannot farm each other up the ladder.
 *
 * Pure functions only; persistence lives in `lib/server/battle-ladder.ts`.
 */

export const RATING_START = 1000;
export const RATING_FLOOR = 100;
/** Rated battles between the same two players per season. */
export const RATED_GAMES_PER_PAIR = 3;
/** Battles before the rating settles from the fast to the normal K. */
export const PROVISIONAL_GAMES = 10;
export const LADDER_SIZE = 50;

const SEASON_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** UTC calendar month, e.g. "2026-12". */
export function seasonKey(at: Date): string {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isSeasonKey(value: string): boolean {
  return SEASON_KEY.test(value);
}

export function seasonBounds(key: string): { start: Date; end: Date } {
  const match = SEASON_KEY.exec(key);
  if (!match) throw new Error(`Not a season key: ${key}`);
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  return { start: new Date(Date.UTC(year, month, 1)), end: new Date(Date.UTC(year, month + 1, 1)) };
}

export function previousSeason(key: string): string {
  const { start } = seasonBounds(key);
  return seasonKey(new Date(start.getTime() - 1));
}

/** "December 2026". */
export function seasonLabel(key: string): string {
  return seasonBounds(key).start.toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Where a player starts a new season, given how their last one ended. */
export function seasonStartRating(previous: number | null): number {
  if (previous === null) return RATING_START;
  return Math.round(RATING_START + (previous - RATING_START) / 2);
}

export function expectedScore(rating: number, opponent: number): number {
  return 1 / (1 + 10 ** ((opponent - rating) / 400));
}

export function kFactor(gamesPlayed: number): number {
  return gamesPlayed < PROVISIONAL_GAMES ? 40 : 24;
}

export interface Rated {
  rating: number;
  games: number;
}

/** Rating change for one player; `score` is 1 for a win, 0.5 a draw, 0 a loss. */
export function ratingDelta(player: Rated, opponent: Rated, score: 0 | 0.5 | 1): number {
  const delta = Math.round(
    kFactor(player.games) * (score - expectedScore(player.rating, opponent.rating)),
  );
  return Math.max(RATING_FLOOR - player.rating, delta);
}

/**
 * Each player's score in a finished battle, or null when it is unrated: no
 * attack was made, so nobody was tested.
 */
export function battleScores(
  state: { winnerId: string | null; history: readonly unknown[] },
  playerIds: readonly [string, string],
): [0 | 0.5 | 1, 0 | 0.5 | 1] | null {
  if (state.history.length === 0) return null;
  if (!state.winnerId) return [0.5, 0.5];
  return playerIds.map((id) => (id === state.winnerId ? 1 : 0)) as [0 | 1, 0 | 1];
}

/** Why a quick match leaves the ladder alone. */
export const QUICK_MATCH_UNRATED_NOTE = 'Unrated: quick matches do not count on the ladder.';

/** What a finished battle did to the ladder, stored on the battle row. */
export type BattleRatingResult =
  | {
      season: string;
      rated: true;
      changes: Array<{ userId: string; before: number; after: number }>;
    }
  | { season: string; rated: false; reason: 'repeat_opponent' | 'practice' };

export function ratingNote(result: BattleRatingResult | null, viewerId: string): string | null {
  if (!result) return null;
  if (!result.rated) {
    if (result.reason === 'practice') return QUICK_MATCH_UNRATED_NOTE;
    return `Unrated: you have already played ${RATED_GAMES_PER_PAIR} ranked battles against this player in ${seasonLabel(result.season)}.`;
  }
  const mine = result.changes.find((change) => change.userId === viewerId);
  if (!mine) return null;
  const delta = mine.after - mine.before;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  return `Ladder rating ${mine.after.toLocaleString('en-US')} (${sign}${Math.abs(delta)})`;
}
