/**
 * lib/server/daily-check-in.ts
 * ---------------------------------------------------------------------------
 * Card of the day and the daily check-in streak.
 *
 * The card of the day is Wikipedia's featured article for the UTC day. It
 * is only shown, never given: owning it already pays a small bonus at
 * check-in, which makes the day's card a reason to look through packs and
 * the market. A check-in pays the streak reward (see `lib/daily-streak.ts`)
 * and is written with optimistic concurrency on the last check-in day, so
 * two taps from two tabs can never pay twice.
 */

import 'server-only';

import {
  DAILY_OWNED_CARD_BONUS,
  dailyStreakStatus,
  planDailyClaim,
  utcDayStart,
  type DailyStreakStatus,
} from '@/lib/daily-streak';
import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import { getFeaturedFeed, type FeaturedFeed } from '@/lib/wikipedia';
import { waitForWikipedia } from '@/lib/with-deadline';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export interface CardOfTheDay {
  title: string;
  displayTitle: string;
  extract: string;
  owned: boolean;
}

export interface DailyCheckInView {
  /** UTC day this view is for, as YYYY-MM-DD. */
  day: string;
  status: DailyStreakStatus;
  cardOfTheDay: CardOfTheDay | null;
  ownedBonus: number;
}

export type DailyClaimResult =
  | { ok: false; code: 'ALREADY_CLAIMED' | 'CONFLICT' | 'NOT_FOUND' }
  | {
      ok: true;
      day: number;
      reward: number;
      bonus: number;
      usedGrace: boolean;
      coins: number;
      status: DailyStreakStatus;
    };

const streakSelect = {
  dailyStreak: true,
  dailyStreakBest: true,
  lastDailyClaimDate: true,
  dailyStreakGraceUsed: true,
} as const;

function toState(row: {
  dailyStreak: number;
  dailyStreakBest: number;
  lastDailyClaimDate: Date | null;
  dailyStreakGraceUsed: boolean;
}) {
  return {
    streak: row.dailyStreak,
    best: row.dailyStreakBest,
    lastClaimDate: row.lastDailyClaimDate,
    graceUsed: row.dailyStreakGraceUsed,
  };
}

/** A check-in never waits longer than this on Wikipedia. */
const FEATURED_WAIT_MS = 5_000;

/** After a failure, how long players are answered without asking Wikipedia again. */
const FEATURED_RETRY_MS = 60_000;

/** The question on its way to Wikipedia, shared by everyone who opens Packs meanwhile. */
let asking: { day: string; feed: ReturnType<typeof getFeaturedFeed> } | null = null;
let askAgainAt = 0;

function askFeed(now: Date) {
  const day = now.toISOString().slice(0, 10);
  if (asking?.day === day) return asking.feed;
  const feed = getFeaturedFeed(now);
  const mine = { day, feed };
  asking = mine;
  const done = () => {
    if (asking === mine) asking = null;
  };
  // An answer that comes after the deadline still counts: it is cached for the next player.
  void feed.then(
    () => {
      askAgainAt = 0;
      done();
    },
    () => done(),
  );
  return feed;
}

/** The day's featured article, or null when Wikipedia can't be reached. */
async function featuredTitle(now: Date) {
  if (Date.now() < askAgainAt) return null;
  try {
    const feed = await waitForWikipedia<FeaturedFeed | null>(
      () => askFeed(now),
      FEATURED_WAIT_MS,
      null,
    );
    if (!feed) askAgainAt = Date.now() + FEATURED_RETRY_MS;
    return feed?.featured ?? null;
  } catch (error) {
    askAgainAt = Date.now() + FEATURED_RETRY_MS;
    console.warn('[daily] featured article unavailable:', error);
    return null;
  }
}

async function ownsTitle(userId: string, wikiTitle: string): Promise<boolean> {
  const copy = await prisma.userCard.findFirst({
    where: { userId, card: { wikiTitle } },
    select: { id: true },
  });
  return copy !== null;
}

export async function getDailyCheckIn(
  userId: string,
  now: Date = new Date(),
): Promise<DailyCheckInView | null> {
  const [user, featured] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: streakSelect }),
    featuredTitle(now),
  ]);
  if (!user) return null;
  const owned = featured ? await ownsTitle(userId, featured.title) : false;
  return {
    day: utcDayStart(now).toISOString().slice(0, 10),
    status: dailyStreakStatus(toState(user), now),
    cardOfTheDay: featured ? { ...featured, owned } : null,
    ownedBonus: DAILY_OWNED_CARD_BONUS,
  };
}

export async function claimDailyCheckIn(
  userId: string,
  now: Date = new Date(),
): Promise<DailyClaimResult> {
  const featured = await featuredTitle(now);
  return steadyTransaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: streakSelect });
    if (!user) return { ok: false, code: 'NOT_FOUND' } as const;
    const plan = planDailyClaim(toState(user), now);
    if (!plan.ok) return { ok: false, code: 'ALREADY_CLAIMED' } as const;

    const owned = featured
      ? (await tx.userCard.findFirst({
          where: { userId, card: { wikiTitle: featured.title } },
          select: { id: true },
        })) !== null
      : false;
    const bonus = owned ? DAILY_OWNED_CARD_BONUS : 0;

    // Only the row still showing the day we read may be updated: a second
    // tab that got here first leaves zero rows, and pays nothing.
    const written = await tx.user.updateMany({
      where: { id: userId, lastDailyClaimDate: user.lastDailyClaimDate },
      data: {
        dailyStreak: plan.next.streak,
        dailyStreakBest: plan.next.best,
        lastDailyClaimDate: plan.next.lastClaimDate,
        dailyStreakGraceUsed: plan.next.graceUsed,
        coins: { increment: plan.reward + bonus },
        coinReason: coinReason('daily_reward'),
      },
    });
    if (written.count !== 1) return { ok: false, code: 'CONFLICT' } as const;

    const after = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { ...streakSelect, coins: true },
    });
    return {
      ok: true,
      day: plan.day,
      reward: plan.reward,
      bonus,
      usedGrace: plan.usedGrace,
      coins: after.coins,
      status: dailyStreakStatus(toState(after), now),
    } as const;
  });
}
