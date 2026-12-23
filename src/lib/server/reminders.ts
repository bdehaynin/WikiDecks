/**
 * lib/server/reminders.ts
 * ---------------------------------------------------------------------------
 * Scheduled reminders that bring players back, run once a day at 20:00 UTC
 * by the Vercel cron `/api/cron/reminders` (see `vercel.json`).
 *
 * - Streak: on the evening (UTC) of the day a player's daily streak of two
 *   or more days would break at midnight, once per day.
 * - Free packs: once per absence, when a player has been away for a day
 *   (and at most 30 days) and free packs are waiting.
 *
 * Each reminder goes by push to the player's devices and by email when the
 * player turned that email on. A player with neither gets nothing. Every
 * reminder is recorded in `email_notices`, so a retried tick never repeats
 * one. A player gets one reminder an evening: the streak goes first, and the
 * free packs wait for the next day. Bots and house accounts are never reminded.
 */

import 'server-only';

import { computeBoosters } from '@/lib/boosters';
import { dailyStreakStatus, utcDayStart } from '@/lib/daily-streak';
import type { EmailNoticeKind } from '@/lib/email-preferences';
import { prisma } from '@/lib/prisma';
import { limitsForUser } from '@/lib/pro';
import {
  claimNotice,
  NOTICE_RECIPIENT_SELECT,
  type NoticeContent,
  type NoticeRecipient,
  releaseNotice,
  sendNoticeEmail,
  wantsEmail,
} from '@/lib/server/email-notices';
import { PUSH_KEEP_SECONDS, pushPublicKey, sendWebPush } from '@/lib/server/web-push';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Streak reminders go out from this UTC hour until midnight. The daily cron
 * runs at 20:00 UTC; the margin covers Vercel's within-the-hour timing.
 */
export const STREAK_REMINDER_FROM_UTC_HOUR = 18;
/** Free-pack reminders wait until the player has been away this long. */
export const FREE_PACK_AWAY_MS = 20 * HOUR_MS;
/** Players away longer than this are no longer reminded. */
export const FREE_PACK_MAX_AWAY_MS = 30 * DAY_MS;
/** Players read at a time. */
const BATCH = 200;
/** Players pushed to at the same time. One after the other, 1,500 filled the job's 5 minutes. */
const PUSHES_AT_ONCE = 10;
/** The job stops starting reminders here. Vercel ends it at 300 s, in the middle of one. */
const RUN_BUDGET_MS = 270_000;

export interface ReminderRun {
  streak: number;
  freePack: number;
}

/**
 * True when the streak is worth saving and ends at the coming UTC midnight
 * unless the player checks in today.
 */
export function streakBreaksTonight(
  state: { streak: number; best: number; lastClaimDate: Date | null; graceUsed: boolean },
  now: Date,
): boolean {
  const status = dailyStreakStatus(state, now);
  if (status.claimedToday || status.streak < 2 || !state.lastClaimDate) return false;
  const gap = Math.round(
    (utcDayStart(now).getTime() - utcDayStart(state.lastClaimDate).getTime()) / DAY_MS,
  );
  // Yesterday's check-in with the grace day spent, or today's grace day.
  return (gap === 1 && state.graceUsed) || gap === 2;
}

async function pushDevices(userIds: string[]): Promise<Set<string>> {
  if (!pushPublicKey() || userIds.length === 0) return new Set();
  const rows = await prisma.webPushSubscription.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true },
    distinct: ['userId'],
  });
  return new Set(rows.map((row) => row.userId));
}

async function remind(
  user: NoticeRecipient,
  kind: EmailNoticeKind,
  refId: string,
  hasPush: boolean,
  content: NoticeContent,
  push: { title: string; body: string; tag: string },
  /** How long a phone that is off may still get the push. */
  pushSeconds = PUSH_KEEP_SECONDS,
): Promise<boolean> {
  try {
    return await deliverReminder(user, kind, refId, hasPush, content, push, pushSeconds);
  } catch (error) {
    // One player's failure (an account deleted meanwhile) must not cost the others theirs.
    console.error('[reminders] one reminder failed', error);
    return false;
  }
}

/**
 * Reminds each player and counts those reached. Pushes go out several at a time; players who also
 * get an email go one by one, for the email service's pace and the daily limit. Whoever is left
 * when the time is up is reminded by the next run, if the reminder still stands.
 */
async function remindEach<T extends NoticeRecipient>(
  users: T[],
  kind: EmailNoticeKind,
  stopAt: number,
  one: (user: T) => Promise<boolean>,
): Promise<number> {
  let sent = 0;
  const byEmail = users.filter((user) => wantsEmail(user, kind));
  const pushOnly = users.filter((user) => !wantsEmail(user, kind));
  for (let start = 0; start < pushOnly.length && Date.now() < stopAt; start += PUSHES_AT_ONCE) {
    const reached = await Promise.all(pushOnly.slice(start, start + PUSHES_AT_ONCE).map(one));
    sent += reached.filter(Boolean).length;
  }
  for (const user of byEmail) {
    if (Date.now() >= stopAt) break;
    if (await one(user)) sent += 1;
  }
  return sent;
}

async function deliverReminder(
  user: NoticeRecipient,
  kind: EmailNoticeKind,
  refId: string,
  hasPush: boolean,
  content: NoticeContent,
  push: { title: string; body: string; tag: string },
  pushSeconds: number,
): Promise<boolean> {
  const email = wantsEmail(user, kind);
  if (!hasPush && !email) return false;
  if (!(await claimNotice(user.id, kind, refId))) return false;
  let delivered = false;
  if (hasPush) {
    // No device may be left: a removed app keeps its line until a push is refused.
    delivered = (await sendWebPush(user.id, { ...push, url: content.path }, pushSeconds)) > 0;
  }
  if (email && (await sendNoticeEmail(user, kind, content))) delivered = true;
  if (!delivered) await releaseNotice(user.id, kind, refId);
  return delivered;
}

export async function sendStreakReminders(
  now: Date = new Date(),
  stopAt = Date.now() + RUN_BUDGET_MS,
): Promise<number> {
  if (now.getUTCHours() < STREAK_REMINDER_FROM_UTC_HOUR) return 0;
  const today = utcDayStart(now);
  let sent = 0;
  let after: string | undefined;
  for (;;) {
    const candidates = await streakCandidates(today, after);
    sent += await remindStreaks(candidates, now, stopAt);
    if (candidates.length < BATCH || Date.now() >= stopAt) return sent;
    after = candidates.at(-1)!.id;
  }
}

/** Players who checked in lately, in id order, one batch after `after`. */
function streakCandidates(today: Date, after?: string) {
  return prisma.user.findMany({
    where: {
      isBot: false,
      isHouse: false,
      dailyStreak: { gte: 2 },
      lastDailyClaimDate: { gte: new Date(today.getTime() - 2 * DAY_MS), lt: today },
    },
    select: {
      ...NOTICE_RECIPIENT_SELECT,
      dailyStreak: true,
      dailyStreakBest: true,
      lastDailyClaimDate: true,
      dailyStreakGraceUsed: true,
    },
    orderBy: { id: 'asc' },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    take: BATCH,
  });
}

async function remindStreaks(
  candidates: Awaited<ReturnType<typeof streakCandidates>>,
  now: Date,
  stopAt: number,
): Promise<number> {
  const today = utcDayStart(now);
  const due = candidates.filter((user) =>
    streakBreaksTonight(
      {
        streak: user.dailyStreak,
        best: user.dailyStreakBest,
        lastClaimDate: user.lastDailyClaimDate,
        graceUsed: user.dailyStreakGraceUsed,
      },
      now,
    ),
  );
  const devices = await pushDevices(due.map((user) => user.id));
  const dayKey = today.toISOString().slice(0, 10);
  // Midnight UTC is the morning in Asia and the afternoon in America: say how long is left.
  const hours = Math.max(1, Math.round((today.getTime() + DAY_MS - now.getTime()) / 3_600_000));
  const left = hours === 1 ? 'an hour' : `${hours} hours`;
  return remindEach(due, 'STREAK', stopAt, (user) => {
    const days = user.dailyStreak;
    return remind(
      user,
      'STREAK',
      dayKey,
      devices.has(user.id),
      {
        subject: `Your ${days}-day WikiDecks streak ends soon`,
        heading: `Keep your ${days}-day streak`,
        body: `Your daily streak ends at midnight UTC, about ${left} after this email was sent, unless you check in today. It takes one tap on the Packs page, and day 7 pays the most.`,
        cta: 'Check in now',
        path: '/pack',
      },
      {
        title: `Your ${days}-day streak ends in about ${left}`,
        body: 'Check in before then to keep it.',
        tag: `streak:${dayKey}`,
      },
      Math.max(60, Math.floor((today.getTime() + DAY_MS - now.getTime()) / 1000)),
    );
  });
}

export async function sendFreePackReminders(
  now: Date = new Date(),
  stopAt = Date.now() + RUN_BUDGET_MS,
): Promise<number> {
  let sent = 0;
  let after: string | undefined;
  for (;;) {
    const candidates = await awayPlayers(now, after);
    const reminded = await remindedOfStreak(candidates, now);
    sent += await remindFreePacks(
      candidates.filter((user) => !reminded.has(user.id)),
      now,
      stopAt,
    );
    if (candidates.length < BATCH || Date.now() >= stopAt) return sent;
    after = candidates.at(-1)!.id;
  }
}

/** Those among these players who already got tonight's streak reminder. */
async function remindedOfStreak(players: { id: string }[], now: Date): Promise<Set<string>> {
  if (players.length === 0) return new Set();
  const rows = await prisma.emailNotice.findMany({
    where: {
      userId: { in: players.map((user) => user.id) },
      kind: 'STREAK',
      refId: utcDayStart(now).toISOString().slice(0, 10),
    },
    select: { userId: true },
  });
  return new Set(rows.map((row) => row.userId));
}

/** Players away for a while who asked for reminders, in id order, one batch after `after`. */
function awayPlayers(now: Date, after?: string) {
  return prisma.user.findMany({
    where: {
      isBot: false,
      isHouse: false,
      OR: [{ emailFreePack: true }, { webPushSubscriptions: { some: {} } }],
      lastSeenAt: {
        lte: new Date(now.getTime() - FREE_PACK_AWAY_MS),
        gte: new Date(now.getTime() - FREE_PACK_MAX_AWAY_MS),
      },
    },
    select: {
      ...NOTICE_RECIPIENT_SELECT,
      freeBoosters: true,
      lastPackRefillAt: true,
      subscriptionTier: true,
      subscriptionExpiresAt: true,
    },
    orderBy: { id: 'asc' },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    take: BATCH,
  });
}

async function remindFreePacks(
  candidates: Awaited<ReturnType<typeof awayPlayers>>,
  now: Date,
  stopAt: number,
): Promise<number> {
  const devices = await pushDevices(candidates.map((user) => user.id));
  return remindEach(candidates, 'FREE_PACK', stopAt, async (user) => {
    if (!user.lastSeenAt) return false;
    const packs = computeBoosters(
      user.freeBoosters,
      user.lastPackRefillAt,
      now.getTime(),
      limitsForUser(user).freePackCooldownMs,
    ).available;
    if (packs < 1) return false;
    const label = packs === 1 ? '1 free pack is' : `${packs} free packs are`;
    return remind(
      user,
      'FREE_PACK',
      // One reminder per absence: a new visit moves lastSeenAt.
      user.lastSeenAt.toISOString(),
      devices.has(user.id),
      {
        subject: `${label.replace(/ is$| are$/, '')} waiting for you on WikiDecks`,
        heading: `${label} ready`,
        body: 'Your free packs kept filling up while you were away. Open them to see which Wikipedia articles you pull next.',
        cta: 'Open my packs',
        path: '/pack',
      },
      {
        title: `${label} ready`,
        body: 'Open them to see which articles you pull next.',
        tag: 'free-packs',
      },
    );
  });
}

export async function runReminders(now: Date = new Date()): Promise<ReminderRun> {
  const stopAt = Date.now() + RUN_BUDGET_MS;
  // Streaks first, as they end tonight. Free packs still go out when the
  // streaks fail, then the run reports it.
  const [streak] = await Promise.allSettled([sendStreakReminders(now, stopAt)]);
  const [freePack] = await Promise.allSettled([sendFreePackReminders(now, stopAt)]);
  if (streak.status === 'rejected') throw streak.reason;
  if (freePack.status === 'rejected') throw freePack.reason;
  return { streak: streak.value, freePack: freePack.value };
}
