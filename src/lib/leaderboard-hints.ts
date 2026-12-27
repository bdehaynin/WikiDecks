/**
 * lib/leaderboard-hints.ts
 *
 * Small rules for how the leaderboard reads, kept pure so the page and its
 * tests agree:
 *
 * - a medal only marks a podium place that would actually pay, so a lone
 *   player at 100 points (or a guild at 0) does not look like a winner;
 * - with few players, the page says how many podium places are still open,
 *   because "anyone can make the podium this week" is the news;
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

/**
 * How many podium rows already hold a paying score. Fewer than
 * `PODIUM_SIZE` means a newcomer who reaches `minPoints` lands on the podium.
 */
export function paidPodiumCount(
  rows: ReadonlyArray<{ rank: number; score: number }>,
  minPoints: number,
): number {
  return rows.filter((row) => earnsMedal(row.rank, row.score, minPoints)).length;
}

/** True when a player last seen at `lastSeenAt` still counts as active. */
export function isActivePlayer(lastSeenAt: Date | string | null, now: number): boolean {
  if (lastSeenAt === null) return false;
  const seen = typeof lastSeenAt === 'string' ? Date.parse(lastSeenAt) : lastSeenAt.getTime();
  return now - seen < HALL_OF_FAME_ACTIVE_DAYS * 86_400_000;
}

/**
 * Three tabs: "Weekly" holds both weekly races (the Battle race and the
 * Theme contest) and the guild board; then the Hall of Fame and the battle
 * ladder.
 */
export type LeaderboardTab = 'weekly' | 'fame' | 'ladder';

export const LEADERBOARD_TABS: ReadonlyArray<readonly [LeaderboardTab, string]> = [
  ['weekly', 'Weekly'],
  ['fame', 'Hall of Fame'],
  ['ladder', 'Battle ladder'],
];

/** Old addresses from before the Weekly tab, still in shared links. */
const OLD_TAB_HASHES: Record<string, LeaderboardTab> = { week: 'weekly', contest: 'weekly' };

/** The tab a `#hash` names, or null when it names none. */
export function tabFromHash(hash: string): LeaderboardTab | null {
  const name = hash.replace(/^#/, '');
  if (LEADERBOARD_TABS.some(([value]) => value === name)) return name as LeaderboardTab;
  return OLD_TAB_HASHES[name] ?? null;
}

/** Everyone, or only the viewer and their friends (ranks stay global). */
export type LeaderboardScope = 'everyone' | 'friends';

/** "3d 4h", "5h 20m" or "12m" left. */
export function formatTimeLeft(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

/** `5h 20m`: time until daily limits start over, for messages written on the server. */
export function untilTomorrow(now: Date = new Date()): string {
  return formatTimeLeft(nextUtcDay(now).getTime() - now.getTime());
}

/**
 * Points the viewer needs to pass the player ranked just above them, or null
 * when they lead or that row is not loaded.
 */
export function pointsToPass(
  rows: ReadonlyArray<{ rank: number; score: number }>,
  me: { rank: number; score: number } | null,
): number | null {
  if (!me || me.rank <= 1) return null;
  const above = rows.find((row) => row.rank === me.rank - 1);
  return above ? above.score - me.score + 1 : null;
}
