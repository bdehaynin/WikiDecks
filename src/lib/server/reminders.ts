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
 * one. Bots and house accounts are never reminded.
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
import { pushPublicKey, sendWebPush } from '@/lib/server/web-push';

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
/** Players read at a time; free-pack reminders send one batch per tick. */
const BATCH = 200;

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
): Promise<boolean> {
  const email = wantsEmail(user, kind);
  if (!hasPush && !email) return false;
  if (!(await claimNotice(user.id, kind, refId))) return false;
  let delivered = false;
  if (hasPush) {
    await sendWebPush(user.id, { ...push, url: content.path });
    delivered = true;
  }
  if (email && (await sendNoticeEmail(user, kind, content))) delivered = true;
  if (!delivered) await releaseNotice(user.id, kind, refId);
  return delivered;
}

export async function sendStreakReminders(now: Date = new Date()): Promise<number> {
  if (now.getUTCHours() < STREAK_REMINDER_FROM_UTC_HOUR) return 0;
  const today = utcDayStart(now);
  let sent = 0;
  let after: string | undefined;
  for (;;) {
    const candidates = await streakCandidates(today, after);
    sent += await remindStreaks(candidates, now);
    if (candidates.length < BATCH) return sent;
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
  let sent = 0;
  for (const user of due) {
    const days = user.dailyStreak;
    const ok = await remind(
      user,
      'STREAK',
      dayKey,
      devices.has(user.id),
      {
        subject: `Your ${days}-day WikiDecks streak ends tonight`,
        heading: `Keep your ${days}-day streak`,
        body: `Your daily streak breaks at midnight UTC unless you check in today. It takes one tap on the Packs page, and the reward grows every day of the week.`,
        cta: 'Check in now',
        path: '/pack',
      },
      {
        title: `Your ${days}-day streak ends tonight`,
        body: 'Check in before midnight UTC to keep it.',
        tag: `streak:${dayKey}`,
      },
    );
    if (ok) sent += 1;
  }
  return sent;
}

export async function sendFreePackReminders(now: Date = new Date()): Promise<number> {
  const candidates = await prisma.user.findMany({
    where: {
      isBot: false,
      isHouse: false,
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
    orderBy: { lastSeenAt: 'desc' },
    take: BATCH,
  });
  const devices = await pushDevices(candidates.map((user) => user.id));
  let sent = 0;
  for (const user of candidates) {
    if (!user.lastSeenAt) continue;
    const packs = computeBoosters(
      user.freeBoosters,
      user.lastPackRefillAt,
      now.getTime(),
      limitsForUser(user).freePackCooldownMs,
    ).available;
    if (packs < 1) continue;
    const label = packs === 1 ? '1 free pack is' : `${packs} free packs are`;
    const ok = await remind(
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
    if (ok) sent += 1;
  }
  return sent;
}

export async function runReminders(now: Date = new Date()): Promise<ReminderRun> {
  const streak = await sendStreakReminders(now);
  const freePack = await sendFreePackReminders(now);
  return { streak, freePack };
}
