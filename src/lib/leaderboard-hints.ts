/**
 * lib/leaderboard-hints.ts
 *
 * Small rules for how the leaderboard reads, kept pure so the page and its
 * tests agree:
 *
 * - a medal only marks a podium place that would actually pay, so a lone
 *   player at 100 points (or a guild at 0) does not look like a winner;
 * - the Hall of Fame keeps long-gone players apart, as Legends.
 */

import { nextUtcDay } from './format';

/** Podium places on every board. */
export const PODIUM_SIZE = 3;

/** Days without a visit after which a Hall of Fame player becomes a Legend. */
export const HALL_OF_FAME_ACTIVE_DAYS = 60;

/** True when this row is on the podium with enough points to be paid. */
export function earnsMedal(rank: number, score: number, minPoints: number): boolean {
  return rank >= 1 && rank <= PODIUM_SIZE && score > 0 && score >= minPoints;
}

/** True when a player last seen at `lastSeenAt` still counts as active. */
export function isActivePlayer(lastSeenAt: Date | string | null, now: number): boolean {
  if (lastSeenAt === null) return false;
  const seen = typeof lastSeenAt === 'string' ? Date.parse(lastSeenAt) : lastSeenAt.getTime();
  return now - seen < HALL_OF_FAME_ACTIVE_DAYS * 86_400_000;
}

/** Everyone, or only the viewer and their friends (ranks stay global). */
export type LeaderboardScope = 'everyone' | 'friends';

/** "3d 4h", "5h 20m" or "12m" left. */
export function formatTimeLeft(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days === 1 && hours === 0) return '24h';
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

/** `5h 20m`: time until daily limits start over, for messages written on the server. */
export function untilTomorrow(now: Date = new Date()): string {
  return formatTimeLeft(nextUtcDay(now).getTime() - now.getTime());
}
