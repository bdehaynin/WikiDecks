import 'server-only';

import { formatNumber, formatPlace } from '@/lib/format';
import { guildWeek } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { localHour } from '@/lib/time-zone';
import { afterResponse } from './after-response';
import { lastWeekWinners, settleGuildWeek, weekScorers } from './guild-weekly';
import { sendWebPush } from './web-push';

/**
 * Pays the guild rewards of the week that just ended, once. The Monday job
 * calls this, and so does the daily one: a failed Monday run is caught up the
 * next day instead of losing the week.
 */
export async function settleWeeklyPayouts(now = Date.now()) {
  try {
    const result = await settleGuildWeek(now);
    if (!result.alreadySettled) await afterResponse('weekly-payouts/push', () => tellWinners(now));
    return { failed: false, result };
  } catch (error) {
    console.error('[weekly-payouts] guilds failed:', error);
    return { failed: true, result: { error: 'Could not settle.' } };
  }
}

/** A prize is no reason to wake anyone: a phone rings only between these local hours. */
const DAY_FROM_HOUR = 8;
const DAY_TO_HOUR = 22;

/** Tells the players who were just paid, on the devices of those for whom it is daytime. */
export async function tellWinners(now: number): Promise<void> {
  const week = guildWeek(guildWeek(now).start.getTime() - 1);
  for (const winner of await lastWeekWinners(now)) {
    const scorers = await weekScorers(prisma, winner.guildId, week);
    const players = await prisma.user.findMany({
      where: {
        id: { in: scorers.map((scorer) => scorer.userId) },
        isBot: false,
        webPushSubscriptions: { some: {} },
      },
      select: { id: true, timeZone: true },
    });
    await Promise.all(
      players
        .filter(({ timeZone }) => {
          const hour = localHour(new Date(now), timeZone);
          return hour !== null && hour >= DAY_FROM_HOUR && hour < DAY_TO_HOUR;
        })
        .map(({ id }) =>
          sendWebPush(id, {
            title: `${winner.name} finished ${formatPlace(winner.place)} last week`,
            body: `You scored for the guild, so ${formatNumber(winner.coins)} WikiCoins are in your balance.`,
            url: '/rewards/rankings',
            tag: `guild-week:${week.key}`,
          }),
        ),
    );
  }
}
