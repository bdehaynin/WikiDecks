/**
 * lib/levels.ts
 * ---------------------------------------------------------------------------
 * Dex levels: one number summarising a player's journey.
 *
 * Pure module - no I/O. Experience equals the leaderboard score (collection
 * power plus the duel-win bounty), so collecting and fighting both level
 * the player. Levels follow a quadratic curve - each level costs more than
 * the last - with `levelForXp` inverting it exactly.
 */

import { DUEL_WIN_SCORE_POINTS } from './guilds';
import type { ScoreCard } from './guilds';
import { collectionValue } from './guilds';

/** Experience for a player: collection power plus duel-win bounty. */
export function experienceFor(collection: readonly ScoreCard[], duelsWon: number): number {
  return collectionValue(collection) + Math.max(0, Math.floor(duelsWon)) * DUEL_WIN_SCORE_POINTS;
}

/** Cumulative XP required to *reach* `level` (level 1 starts at 0). */
export function xpForLevel(level: number): number {
  const levelIndex = Math.max(1, Math.floor(level));
  return 1000 * (levelIndex - 1) * (levelIndex - 1);
}

export interface LevelProgress {
  level: number;
  /** XP earned towards the *next* level. */
  current: number;
  /** XP needed from this level's floor to the next. */
  needed: number;
}

/** Invert the curve: level plus progress within it. */
export function levelForXp(xp: number): LevelProgress {
  const total = Math.max(0, Math.floor(xp));
  const level = Math.floor(Math.sqrt(total / 1000)) + 1;
  const floor = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return { level, current: total - floor, needed: next - floor };
}
