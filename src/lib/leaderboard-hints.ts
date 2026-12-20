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

export type LeaderboardTab = 'contest' | 'week' | 'fame' | 'ladder';

export const LEADERBOARD_TABS: ReadonlyArray<readonly [LeaderboardTab, string]> = [
  ['contest', 'Weekly contest'],
  ['week', 'This week'],
  ['fame', 'Hall of Fame'],
  ['ladder', 'Battle ladder'],
];

/** The tab a `#hash` names, or null when it names none. */
export function tabFromHash(hash: string): LeaderboardTab | null {
  const name = hash.replace(/^#/, '');
  return LEADERBOARD_TABS.some(([value]) => value === name) ? (name as LeaderboardTab) : null;
}

/**
 * The tab to open when the address names none: the weekly contest, unless
 * nobody has entered it yet while the weekly board has players.
 */
export function defaultTab(
  contestPlayers: number | null,
  weeklyPlayers: number | null,
): LeaderboardTab {
  if (contestPlayers === null) return 'week';
  if (contestPlayers === 0 && (weeklyPlayers ?? 0) > 0) return 'week';
  return 'contest';
}
