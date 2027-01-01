/**
 * lib/server/reminders.ts
 * ---------------------------------------------------------------------------
 * Scheduled reminders that bring players back, sent in each player's own
 * evening. The Vercel cron `/api/cron/reminders` runs a few times a day (see
 * `REMINDER_RUN_UTC_HOURS` and `vercel.json`); each run reminds the players
 * whose local time is evening then (`reminderDue`). The browser reports the
 * player's time zone with the bell's reads; without one, the day's last run
 * (20:00 UTC, as before) covers them.
 *
 * - Streak: on the day a player's daily streak of two or more days would
 *   break at midnight UTC, once per day, and only from the 10:00 UTC run on
 *   (`STREAK_FROM_UTC_HOUR`), so one player's evening never spans two streak
 *   days and no one is told of a deadline a whole day away.
 * - Friends: when other players wait for an absent player's answer (a battle
 *   turn, a challenge, a trade offer, a friend request), one email that sums
 *   up what is new. Email only: push tells each of these at once, so players
 *   with a device that gets them are left out.
 * - Free packs: once per absence, when a player has been away for a day
 *   (and at most 30 days) and free packs are waiting.
 *
 * Each reminder goes by push to the player's devices and by email when the
 * player turned that email on. A player with neither gets nothing. Every
 * reminder is recorded in `email_notices`, so a retried tick never repeats
 * one. Free packs wait for the next day when the evening already brought
 * another reminder. Bots and house accounts are never reminded.
 */

import 'server-only';

import { computeBoosters } from '@/lib/boosters';
import { dailyStreakStatus, utcDayStart } from '@/lib/daily-streak';
import type { EmailNoticeKind } from '@/lib/email-preferences';
import { prisma } from '@/lib/prisma';
import { limitsForUser } from '@/lib/pro';
import { deadlineOnClock, localHour } from '@/lib/time-zone';
import {
  claimNotice,
  NOTICE_RECIPIENT_SELECT,
  type NoticeContent,
  type NoticeRecipient,
  releaseNotice,
  sendNoticeEmail,
  wantsEmail,
} from '@/lib/server/email-notices';
import { friendsWaitingEmail } from '@/lib/friends-waiting';
import { waitingFor } from '@/lib/server/friends-waiting';
import { suspendedWhere } from '@/lib/server/suspended-now';
import { PUSH_KEEP_SECONDS, pushPublicKey, sendWebPush } from '@/lib/server/web-push';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The UTC hours the reminder cron runs at, one `vercel.json` entry each (a
 * Hobby cron runs once a day, somewhere within its hour). Each catches the
 * time zones whose evening it falls in: 01:00 the Americas, 10:00 East Asia
 * and Oceania, 14:00 South Asia and the Gulf, 17:00 and 20:00 Europe and
 * Africa. 20:00 stays the last, as it was before time zones were kept.
 */
export const REMINDER_RUN_UTC_HOURS = [1, 10, 14, 17, 20] as const;
/** A run from this UTC hour on is the day's last: the last chance before a streak ends. */
export const LAST_RUN_UTC_HOUR = 20;
/** Local evening, when a reminder is welcome: from 5 PM to midnight. */
export const EVENING_FROM_LOCAL_HOUR = 17;
/** Before this local hour it is night: the day's last run wakes no one up. */
export const DAY_FROM_LOCAL_HOUR = 9;
/**
 * Streak reminders start with the run at this UTC hour, at most 16 hours before the streak ends
 * at midnight UTC. Earlier, the 01:00 run would reach the Americas a whole day ahead, and in
 * Brazil the same evening as the 20:00 run of the day before: two streak reminders in one evening.
 */
export const STREAK_FROM_UTC_HOUR = 8;

/** Whether this run sends streak reminders at all (free-pack reminders go out at every run). */
export function streakRun(now: Date): boolean {
  return now.getUTCHours() >= STREAK_FROM_UTC_HOUR;
}

/**
 * Whether this run reminds a player in `timeZone`: in their evening; else, at
 * the day's last run, when their time zone is unknown or when it is daytime
 * there and no streak run falls in their evening (the zones such as Hawaii or
 * the Americas' east coast that only the last run reaches by day). Never at night.
 */
export function reminderDue(timeZone: string | null | undefined, now: Date): boolean {
  const hour = localHour(now, timeZone);
  const lastRun = now.getUTCHours() >= LAST_RUN_UTC_HOUR;
  if (hour === null) return lastRun;
  if (hour >= EVENING_FROM_LOCAL_HOUR) return true;
  return lastRun && hour >= DAY_FROM_LOCAL_HOUR && !eveningStreakRun(timeZone, now);
}

/**
 * Whether one of the day's streak runs falls in this zone's evening. New Zealand
 * has one (10:00 UTC is 11 PM there), so the last run, 9 AM there, would be a
 * second streak reminder the same local day.
 */
function eveningStreakRun(timeZone: string | null | undefined, now: Date): boolean {
  return REMINDER_RUN_UTC_HOURS.some((utcHour) => {
    if (utcHour < STREAK_FROM_UTC_HOUR) return false;
    const run = new Date(now);
    run.setUTCHours(utcHour, 0, 0, 0);
    return (localHour(run, timeZone) ?? 0) >= EVENING_FROM_LOCAL_HOUR;
  });
}

/** The email for a streak that ends at `ends`; exported for tests. */
export function streakEmail(
  days: number,
  ends: Date,
  timeZone: string | null | undefined,
): NoticeContent {
  return {
    subject: `Your ${days}-day WikiDecks streak ends soon`,
    heading: `Keep your ${days}-day streak`,
    body: `Check in before ${deadlineOnClock(ends, timeZone)} to keep your streak going. It takes one tap, and the biggest reward comes every 7th day.`,
    cta: 'Check in now',
    path: '/pack',
  };
}

/** The same reminder for a phone, which shows little text; exported for tests. */
export function streakPush(
  days: number,
  ends: Date,
  timeZone: string | null | undefined,
): { title: string; body: string } {
  return {
    title: `Keep your ${days}-day streak`,
    body: `Check in before ${deadlineOnClock(ends, timeZone)}. It takes one tap.`,
  };
}

/** The email for free packs waiting; exported for tests. */
export function freePackEmail(packs: number): NoticeContent {
  const one = packs === 1;
  return {
    subject: `${one ? 'A free pack is' : `${packs} free packs are`} waiting for you on WikiDecks`,
    heading: one ? 'Your free pack is ready' : `Your ${packs} free packs are ready`,
    body: `Open ${one ? 'it' : 'them'} to see which Wikipedia articles you pull next.`,
    cta: one ? 'Open my pack' : 'Open my packs',
    path: '/pack',
  };
}

/** Free-pack reminders wait until the player has been away this long. */
export const FREE_PACK_AWAY_MS = 20 * HOUR_MS;
/** Players away longer than this are no longer reminded. */
export const FREE_PACK_MAX_AWAY_MS = 30 * DAY_MS;
/** Two reminders closer than this are for the same evening; the next evening's run is a day away. */
const SAME_EVENING_MS = 16 * HOUR_MS;
/** Players read at a time. */
const BATCH = 200;
/** Players pushed to at the same time. One after the other, 1,500 filled the job's 5 minutes. */
const PUSHES_AT_ONCE = 10;
/** The job stops starting reminders here. Vercel ends it at 300 s, in the middle of one. */
const RUN_BUDGET_MS = 270_000;

export interface ReminderRun {
  streak: number;
  friends: number;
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
  if (!streakRun(now)) return 0;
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
      NOT: suspendedWhere(new Date()),
      dailyStreak: { gte: 2 },
      lastDailyClaimDate: { gte: new Date(today.getTime() - 2 * DAY_MS), lt: today },
    },
    select: {
      ...NOTICE_RECIPIENT_SELECT,
      dailyStreak: true,
      dailyStreakBest: true,
      lastDailyClaimDate: true,
      dailyStreakGraceUsed: true,
      timeZone: true,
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
  const due = candidates.filter(
    (user) =>
      reminderDue(user.timeZone, now) &&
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
  const ends = new Date(today.getTime() + DAY_MS);
  return remindEach(due, 'STREAK', stopAt, (user) => {
    const days = user.dailyStreak;
    return remind(
      user,
      'STREAK',
      dayKey,
      devices.has(user.id),
      streakEmail(days, ends, user.timeZone),
      { ...streakPush(days, ends, user.timeZone), tag: `streak:${dayKey}` },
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
    const reminded = await remindedThisEvening(candidates, now, ['STREAK', 'FRIENDS']);
    sent += await remindFreePacks(
      candidates.filter((user) => !reminded.has(user.id)),
      now,
      stopAt,
    );
    if (candidates.length < BATCH || Date.now() >= stopAt) return sent;
    after = candidates.at(-1)!.id;
  }
}

/** Away this long, a player does not see the bell, and may not be back this evening. */
export const FRIENDS_AWAY_MS = 2 * HOUR_MS;

/** Emails players whom other players are waiting for, when something is new since they left. */
export async function sendFriendReminders(
  now: Date = new Date(),
  stopAt = Date.now() + RUN_BUDGET_MS,
): Promise<number> {
  let sent = 0;
  let after: string | undefined;
  for (;;) {
    const candidates = await absentPlayers(now, after);
    const due = candidates.filter((user) => reminderDue(user.timeZone, now));
    const reminded = await remindedThisEvening(due, now, ['FRIENDS']);
    sent += await remindFriends(
      due.filter((user) => !reminded.has(user.id)),
      now,
      stopAt,
    );
    if (candidates.length < BATCH || Date.now() >= stopAt) return sent;
    after = candidates.at(-1)!.id;
  }
}

/** Players away for a while that only an email can reach, in id order, one batch after `after`. */
function absentPlayers(now: Date, after?: string) {
  return prisma.user.findMany({
    where: {
      isBot: false,
      isHouse: false,
      NOT: suspendedWhere(new Date()),
      emailFriends: true,
      webPushSubscriptions: { none: {} },
      lastSeenAt: {
        lte: new Date(now.getTime() - FRIENDS_AWAY_MS),
        gte: new Date(now.getTime() - FREE_PACK_MAX_AWAY_MS),
      },
    },
    select: { ...NOTICE_RECIPIENT_SELECT, timeZone: true },
    orderBy: { id: 'asc' },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    take: BATCH,
  });
}

async function remindFriends(
  due: Awaited<ReturnType<typeof absentPlayers>>,
  now: Date,
  stopAt: number,
): Promise<number> {
  const waiting = await waitingFor(due, now);
  const dayKey = utcDayStart(now).toISOString().slice(0, 10);
  const users = due.filter((user) => waiting.has(user.id));
  return remindEach(users, 'FRIENDS', stopAt, async (user) => {
    const content = friendsWaitingEmail(waiting.get(user.id) ?? [], user.timeZone);
    if (!content) return false;
    return remind(user, 'FRIENDS', dayKey, false, content, { title: '', body: '', tag: '' });
  });
}

/**
 * Those among these players who already got one of these reminders this evening. By the hours since, not
 * by the UTC day: an evening in the Americas goes on past midnight UTC, so the 20:00 run's streak
 * reminder was followed by the 01:00 run's free packs.
 */
async function remindedThisEvening(
  players: { id: string }[],
  now: Date,
  kinds: EmailNoticeKind[],
): Promise<Set<string>> {
  if (players.length === 0) return new Set();
  const rows = await prisma.emailNotice.findMany({
    where: {
      userId: { in: players.map((user) => user.id) },
      kind: { in: kinds },
      createdAt: { gt: new Date(now.getTime() - SAME_EVENING_MS) },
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
      NOT: suspendedWhere(new Date()),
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
      timeZone: true,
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
  const due = candidates.filter((user) => reminderDue(user.timeZone, now));
  const devices = await pushDevices(due.map((user) => user.id));
  return remindEach(due, 'FREE_PACK', stopAt, async (user) => {
    if (!user.lastSeenAt) return false;
    const packs = computeBoosters(
      user.freeBoosters,
      user.lastPackRefillAt,
      now.getTime(),
      limitsForUser(user).freePackCooldownMs,
    ).available;
    if (packs < 1) return false;
    const content = freePackEmail(packs);
    return remind(
      user,
      'FREE_PACK',
      // One reminder per absence: a new visit moves lastSeenAt.
      user.lastSeenAt.toISOString(),
      devices.has(user.id),
      content,
      { title: content.heading, body: content.body, tag: 'free-packs' },
    );
  });
}

export async function runReminders(now: Date = new Date()): Promise<ReminderRun> {
  const stopAt = Date.now() + RUN_BUDGET_MS;
  // Streaks first, as they end tonight. The others still go out when one
  // kind fails, then the run reports it.
  const [streak] = await Promise.allSettled([sendStreakReminders(now, stopAt)]);
  const [friends] = await Promise.allSettled([sendFriendReminders(now, stopAt)]);
  const [freePack] = await Promise.allSettled([sendFreePackReminders(now, stopAt)]);
  if (streak.status === 'rejected') throw streak.reason;
  if (friends.status === 'rejected') throw friends.reason;
  if (freePack.status === 'rejected') throw freePack.reason;
  return { streak: streak.value, friends: friends.value, freePack: freePack.value };
}
