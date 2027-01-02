/**
 * lib/server/battle-reminders.ts
 * ---------------------------------------------------------------------------
 * A 1v1 battle gives each move 24 hours, and the player who lets them run out
 * loses it. The push sent at the opponent's move may have been missed, so the
 * reminder job (see `reminders.ts`) sends one more, by push only, at its last
 * run before the deadline that falls in the player's day. One reminder per
 * move; several battles running out together make one push.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { localHour } from '@/lib/time-zone';
import { owesMove } from '@/lib/wiki-battle';
import { readTurnStates } from '@/lib/server/battle-turns';
import {
  DAY_FROM_LOCAL_HOUR,
  deadlineText,
  REMINDER_RUN_UTC_HOURS,
} from '@/lib/server/reminder-times';
import { suspendedWhere } from '@/lib/server/suspended-now';
import { sendWebPush } from '@/lib/server/web-push';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Less time than this and the push would arrive too late to play. */
const TOO_LATE_MS = 5 * 60 * 1000;
/** Battles read at a time. */
const BATCH = 500;
const PUSHES_AT_ONCE = 10;
const KIND = 'BATTLE';

/** Whether a push is welcome: not at night. Without a time zone, always. */
function byDay(now: Date, timeZone: string | null | undefined): boolean {
  const hour = localHour(now, timeZone);
  return hour === null || hour >= DAY_FROM_LOCAL_HOUR;
}

/** Whether this run is the last one before the deadline that reaches the player by day. */
export function battleReminderDue(
  expiresAt: Date,
  timeZone: string | null | undefined,
  now: Date,
): boolean {
  const left = expiresAt.getTime() - now.getTime();
  if (left < TOO_LATE_MS || left > DAY_MS || !byDay(now, timeZone)) return false;
  for (let hours = 1; hours * HOUR_MS < left; hours += 1) {
    const later = new Date(now.getTime() + hours * HOUR_MS);
    later.setUTCMinutes(0, 0, 0);
    if (!(REMINDER_RUN_UTC_HOURS as readonly number[]).includes(later.getUTCHours())) continue;
    // A run starts somewhere within its hour, so only its end is a safe promise.
    const latest = new Date(later.getTime() + HOUR_MS);
    if (latest.getTime() + TOO_LATE_MS <= expiresAt.getTime() && byDay(later, timeZone)) {
      return false;
    }
  }
  return true;
}

interface WaitingBattle {
  id: string;
  status: string;
  rival: string;
  expiresAt: Date;
}

/** What the phone says; `battles` has the first to run out first. Exported for tests. */
export function battleReminderPush(
  battles: WaitingBattle[],
  timeZone: string | null | undefined,
): { title: string; body: string; url: string; tag: string } {
  const first = battles[0]!;
  const before = deadlineText(first.expiresAt, timeZone);
  const tag = `battle-reminder:${first.id}:${first.expiresAt.getTime()}`;
  if (battles.length > 1) {
    return {
      title: `${battles.length} battles are waiting for you`,
      body: `The first one runs out at ${before}.`,
      url: '/battle',
      tag,
    };
  }
  return {
    title:
      first.status === 'pending'
        ? `${first.rival} is waiting for your answer`
        : `Your move against ${first.rival}`,
    body:
      first.status === 'pending'
        ? `The challenge runs out at ${before}.`
        : first.status === 'deck_selection'
          ? `Choose your deck before ${before}.`
          : `Play before ${before} or the battle ends.`,
    url: `/battle/${first.id}`,
    tag,
  };
}

/** Sends the reminders of this run; returns how many players were reached. */
export async function sendBattleReminders(now: Date, stopAt: number): Promise<number> {
  const person = {
    select: { id: true, username: true, isBot: true, timeZone: true },
  } as const;
  const battles = await prisma.wikiBattle.findMany({
    where: {
      status: { in: ['pending', 'deck_selection', 'active'] },
      expiresAt: {
        gt: new Date(now.getTime() + TOO_LATE_MS),
        lte: new Date(now.getTime() + DAY_MS),
      },
      OR: [
        { challenger: { webPushSubscriptions: { some: {} } } },
        { opponent: { webPushSubscriptions: { some: {} } } },
      ],
    },
    select: {
      id: true,
      status: true,
      expiresAt: true,
      challenger: person,
      opponent: person,
    },
    orderBy: { expiresAt: 'asc' },
    take: BATCH,
  });
  const states = await readTurnStates(battles.map((battle) => battle.id));
  const byPlayer = new Map<string, { timeZone: string | null; battles: WaitingBattle[] }>();
  for (const { challenger, opponent, ...battle } of battles) {
    const state = states.get(battle.id);
    if (!state || !challenger || !opponent) continue;
    for (const [me, rival] of [
      [challenger, opponent],
      [opponent, challenger],
    ] as const) {
      if (me.isBot || !owesMove(battle.status, state, me.id)) continue;
      // A quick match left before it began: nobody waits, and nothing is lost when it runs out.
      if (rival.isBot && battle.status === 'deck_selection') continue;
      if (!battleReminderDue(battle.expiresAt, me.timeZone, now)) continue;
      const waiting = byPlayer.get(me.id) ?? { timeZone: me.timeZone, battles: [] };
      waiting.battles.push({ ...battle, rival: rival.username });
      byPlayer.set(me.id, waiting);
    }
  }
  if (byPlayer.size === 0) return 0;
  const reachable = await prisma.user.findMany({
    where: {
      id: { in: [...byPlayer.keys()] },
      webPushSubscriptions: { some: {} },
      NOT: suspendedWhere(now),
    },
    select: { id: true },
  });
  let sent = 0;
  for (let at = 0; at < reachable.length && Date.now() < stopAt; at += PUSHES_AT_ONCE) {
    const reached = await Promise.all(
      reachable.slice(at, at + PUSHES_AT_ONCE).map(async ({ id }) => {
        const { timeZone, battles: waiting } = byPlayer.get(id)!;
        try {
          return await remindPlayer(id, waiting, timeZone, now);
        } catch (error) {
          // One player's failure must not cost the others theirs.
          console.error('[reminders] one battle reminder failed', error);
          return false;
        }
      }),
    );
    sent += reached.filter(Boolean).length;
  }
  return sent;
}

async function remindPlayer(
  userId: string,
  waiting: WaitingBattle[],
  timeZone: string | null,
  now: Date,
): Promise<boolean> {
  const refOf = (battle: WaitingBattle) => `${battle.id}:${battle.expiresAt.getTime()}`;
  const claimed = await prisma.emailNotice.createManyAndReturn({
    data: waiting.map((battle) => ({ userId, kind: KIND, refId: refOf(battle) })),
    skipDuplicates: true,
    select: { refId: true },
  });
  const mine = new Set(claimed.map((row) => row.refId));
  const battles = waiting.filter((battle) => mine.has(refOf(battle)));
  if (battles.length === 0) return false;
  const seconds = Math.floor((battles[0]!.expiresAt.getTime() - now.getTime()) / 1000);
  const reached = await sendWebPush(userId, battleReminderPush(battles, timeZone), seconds);
  if (reached > 0) return true;
  // Nothing was delivered: a later run may try again.
  await prisma.emailNotice.deleteMany({ where: { userId, kind: KIND, refId: { in: [...mine] } } });
  return false;
}
