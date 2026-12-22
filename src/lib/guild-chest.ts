/**
 * lib/guild-chest.ts
 *
 * The weekly guild chest: one shared goal for the whole guild each week
 * (collect cards, win battles or gift cards, in turn), with three chests on
 * the way. Every member who helped that week opens each chest the guild
 * reaches. Unlike the weekly board, nobody has to beat another guild: a
 * small guild that plays together fills its chest too.
 *
 * Pure rules only; counting and claiming live in `lib/server/guild-chest.ts`.
 */

import { guildWeek } from '@/lib/guilds';

export type ChestGoalKind = 'cards' | 'battles' | 'gifts';

export interface ChestGoal {
  kind: ChestGoalKind;
  /** Shown as "Together: {label}". */
  label: string;
  /** Unit for one member's share, singular and plural. */
  unit: [string, string];
  perMember: number;
}

/** In turn, one per week. */
export const CHEST_GOALS: readonly ChestGoal[] = [
  { kind: 'cards', label: 'collect new cards', unit: ['card', 'cards'], perMember: 40 },
  { kind: 'battles', label: 'win battles', unit: ['win', 'wins'], perMember: 3 },
  { kind: 'gifts', label: 'gift cards to guildmates', unit: ['gift', 'gifts'], perMember: 1 },
];

/**
 * Small guilds aim as if they had this many members, so a solo guild cannot
 * fill its chest with one evening of play.
 */
export const CHEST_MIN_TEAM = 3;

export const CHEST_TIERS = [
  { tier: 1, name: 'Bronze chest', share: 1 / 3, coins: 25 },
  { tier: 2, name: 'Silver chest', share: 2 / 3, coins: 50 },
  { tier: 3, name: 'Gold chest', share: 1, coins: 100 },
] as const;

export type ChestTier = (typeof CHEST_TIERS)[number]['tier'];

const WEEK_MS = 7 * 86_400_000;

/** The goal of the guild week that contains `now`. */
export function chestGoalFor(now = Date.now()): ChestGoal {
  const index = Math.floor(guildWeek(now).start.getTime() / WEEK_MS);
  return CHEST_GOALS[((index % CHEST_GOALS.length) + CHEST_GOALS.length) % CHEST_GOALS.length]!;
}

export function chestTarget(goal: ChestGoal, humanMembers: number): number {
  return goal.perMember * Math.max(CHEST_MIN_TEAM, humanMembers);
}

/** Points the guild needs for each chest, rounded up so the gold chest is the full target. */
export function chestThresholds(target: number) {
  return CHEST_TIERS.map((t) => ({ ...t, needed: Math.max(1, Math.ceil(target * t.share)) }));
}

export function reachedTiers(progress: number, target: number): ChestTier[] {
  return chestThresholds(target)
    .filter((t) => progress >= t.needed)
    .map((t) => t.tier);
}

/** A player opens a reached chest once per week, and only after helping that week. */
export function canOpenChest(input: {
  tier: number;
  /** Chests the guild reached this week (`reachedTiers`, and any kept from earlier). */
  reached: readonly number[];
  contribution: number;
  alreadyOpened: readonly number[];
}): 'ok' | 'not_reached' | 'no_contribution' | 'already_opened' | 'unknown_tier' {
  if (!CHEST_TIERS.some((t) => t.tier === input.tier)) return 'unknown_tier';
  if (input.alreadyOpened.includes(input.tier)) return 'already_opened';
  if (!input.reached.includes(input.tier)) return 'not_reached';
  if (input.contribution < 1) return 'no_contribution';
  return 'ok';
}

export function chestCoins(tier: number): number {
  return CHEST_TIERS.find((t) => t.tier === tier)?.coins ?? 0;
}
