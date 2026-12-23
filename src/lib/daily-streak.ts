/**
 * lib/daily-streak.ts
 * ---------------------------------------------------------------------------
 * Daily check-in and its 7-day streak. Pure module - no I/O.
 *
 * Days are UTC days, like the duel allowance. A check-in on the day after
 * the last one grows the streak. Missing a single day is forgiven once per
 * week of streak (the "grace day"); missing more starts over at day 1.
 * Rewards are small on purpose and climb across the week, with day 7
 * the biggest one, then the week starts again at day 1.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Coins for days 1 to 7 of a streak week. Day 7 is the biggest reward (set by the owner). */
export const DAILY_STREAK_REWARDS = [10, 10, 15, 15, 20, 25, 50] as const;

/** Extra coins when the player already owns the card of the day. */
export const DAILY_OWNED_CARD_BONUS = 15;

export interface DailyStreakState {
  streak: number;
  best: number;
  /** Start of the UTC day of the last check-in, or null if never. */
  lastClaimDate: Date | string | null;
  graceUsed: boolean;
}

export interface DailyStreakStatus {
  claimedToday: boolean;
  /** The streak as it stands now: 0 once it has lapsed. */
  streak: number;
  best: number;
  /** Day of the week (1 to 7) the next check-in counts as. */
  nextDay: number;
  /** Coins the next check-in pays, before the owned-card bonus. */
  nextReward: number;
  /** True when today's check-in would spend the grace day to keep the streak. */
  usesGrace: boolean;
  /** True when a single missed day would still be forgiven. */
  graceAvailable: boolean;
}

export function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function daysBetween(earlier: Date, later: Date): number {
  return Math.round((utcDayStart(later).getTime() - utcDayStart(earlier).getTime()) / DAY_MS);
}

function toDate(value: Date | string | null): Date | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Day of the week (1 to 7) for a streak length. */
export function streakDay(streak: number): number {
  return streak <= 0 ? 1 : ((streak - 1) % 7) + 1;
}

export function rewardForDay(day: number): number {
  return DAILY_STREAK_REWARDS[Math.min(Math.max(day, 1), 7) - 1] ?? 0;
}

export function dailyStreakStatus(state: DailyStreakState, now: Date): DailyStreakStatus {
  const last = toDate(state.lastClaimDate);
  const gap = last ? daysBetween(last, now) : null;
  const claimedToday = gap === 0;
  const alive = gap !== null && (gap <= 1 || (gap === 2 && !state.graceUsed));
  const streak = alive ? state.streak : 0;
  const usesGrace = gap === 2 && !state.graceUsed;
  const nextDay = streakDay(streak + 1);
  return {
    claimedToday,
    streak,
    best: Math.max(state.best, streak),
    nextDay,
    nextReward: rewardForDay(nextDay),
    usesGrace,
    // A streak that ended starts over with its grace day.
    graceAvailable: !alive || !state.graceUsed,
  };
}

export type DailyClaimPlan =
  | { ok: false; reason: 'ALREADY_CLAIMED' }
  | {
      ok: true;
      day: number;
      reward: number;
      usedGrace: boolean;
      next: { streak: number; best: number; lastClaimDate: Date; graceUsed: boolean };
    };

/** What a check-in at `now` does to the stored state. */
export function planDailyClaim(state: DailyStreakState, now: Date): DailyClaimPlan {
  const status = dailyStreakStatus(state, now);
  if (status.claimedToday) return { ok: false, reason: 'ALREADY_CLAIMED' };
  const streak = status.streak + 1;
  const day = streakDay(streak);
  // A finished week refreshes the grace day for the next one.
  const graceUsed =
    day === 7 ? false : status.streak === 0 ? false : status.usesGrace || state.graceUsed;
  return {
    ok: true,
    day,
    reward: rewardForDay(day),
    usedGrace: status.usesGrace,
    next: {
      streak,
      best: Math.max(state.best, streak),
      lastClaimDate: utcDayStart(now),
      graceUsed,
    },
  };
}
