/**
 * lib/weekly-board.ts
 * ---------------------------------------------------------------------------
 * Rules of the weekly players board. Pure module - no I/O.
 *
 * The board ranks what a player DID this week (the same scoring events that
 * feed the guild board: duel wins, auction income, card gifts), not what they
 * own, so a new player can top it. It resets every Monday 00:00 UTC (see
 * `guildWeek`). When a week settles, everyone who played earns something:
 *
 * - at least `WEEKLY_PLAYER_MIN_POINTS` points: a participation reward
 * - top 10% of the board: a bigger reward
 * - top 3: the biggest rewards
 */

/** Minimum weekly points to count as having played (one duel win is 500). */
export const WEEKLY_PLAYER_MIN_POINTS = 250;

/** WikiCoins for 1st, 2nd and 3rd place. */
export const WEEKLY_PLAYER_TOP_REWARDS = [500, 300, 200] as const;

/** WikiCoins for the rest of the top 10%. */
export const WEEKLY_PLAYER_TOP_PERCENT_REWARD = 150;

/** Share of the board, rounded up, that earns the top-percent reward. */
export const WEEKLY_PLAYER_TOP_PERCENT = 0.1;

/** WikiCoins for every other player at or above the minimum. */
export const WEEKLY_PLAYER_PARTICIPATION_REWARD = 50;

/** How many rows the public weekly board shows. */
export const WEEKLY_BOARD_SIZE = 20;

/** Last rank that earns the top-percent reward on a board of `total` players. */
export function topPercentCutoff(total: number): number {
  return Math.max(WEEKLY_PLAYER_TOP_REWARDS.length, Math.ceil(total * WEEKLY_PLAYER_TOP_PERCENT));
}

/** WikiCoins earned for finishing `rank` (1-based) of `total` players with `score` points. */
export function weeklyPlayerReward(rank: number, total: number, score: number): number {
  if (score < WEEKLY_PLAYER_MIN_POINTS || rank < 1) return 0;
  const top = WEEKLY_PLAYER_TOP_REWARDS[rank - 1];
  if (top !== undefined) return top;
  if (rank <= topPercentCutoff(total)) return WEEKLY_PLAYER_TOP_PERCENT_REWARD;
  return WEEKLY_PLAYER_PARTICIPATION_REWARD;
}

export interface WeeklyStanding {
  rank: number;
  score: number;
  total: number;
  /** Reward this standing would earn if the week ended now. */
  projectedCoins: number;
  /** Points needed to pass the player one rank above (null when already 1st). */
  pointsToNextRank: number | null;
}

/** A player's standing from their row and the row just above them (if any). */
export function weeklyStanding(
  row: { rank: number; score: number },
  above: { score: number } | null,
  total: number,
): WeeklyStanding {
  return {
    rank: row.rank,
    score: row.score,
    total,
    projectedCoins: weeklyPlayerReward(row.rank, total, row.score),
    pointsToNextRank: above ? Math.max(1, above.score - row.score + 1) : null,
  };
}
