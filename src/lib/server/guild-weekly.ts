import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import { guildWeek, WEEKLY_GUILD_REWARDS, WEEKLY_REWARD_MIN_PLAYERS } from '@/lib/guilds';
import { retryPayout } from './transaction-errors';

export interface WeeklyGuildEntry {
  guildId: string;
  name: string;
  battles: number;
  /** Points from battles: 500 per 1v1 win, other amounts for group rooms. */
  battlePoints: number;
  auctions: number;
  influence: number;
  gifts: number;
  score: number;
  /** Members not run by the game, right now. */
  playerCount: number;
}

/** Same eligibility and week boundaries for member splits and the global board. */
export async function weeklyGuildContributions(guildId: string, now = Date.now()) {
  const week = guildWeek(now);
  const rows = await prisma.$queryRaw<
    Array<{ userId: string; kind: string; points: number; count: number }>
  >(Prisma.sql`
    SELECT a."userId", a.kind, SUM(a.points)::int AS points, COUNT(*)::int AS count
    FROM guild_activities a JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
    WHERE a."guildId" = ${guildId} AND a."createdAt" >= ${week.start} AND a."createdAt" < ${week.end}
    GROUP BY a."userId", a.kind
  `);
  return rows.map((r) => ({
    userId: r.userId,
    kind: r.kind,
    _sum: { points: r.points },
    _count: r.count,
  }));
}

export async function weeklyGuildBoard(tx: Prisma.TransactionClient = prisma, now = Date.now()) {
  const week = guildWeek(now);
  const entries = await tx.$queryRaw<WeeklyGuildEntry[]>(Prisma.sql`
    SELECT g.id AS "guildId", g.name,
      COUNT(*) FILTER (WHERE a.kind = 'BATTLE')::int AS battles,
      COALESCE(SUM(a.points) FILTER (WHERE a.kind = 'BATTLE'), 0)::int AS "battlePoints",
      COALESCE(SUM(a.points) FILTER (WHERE a.kind = 'AUCTION'), 0)::int AS auctions,
      COALESCE(SUM(a.points) FILTER (WHERE a.kind = 'GIFT'), 0)::int AS influence,
      COUNT(*) FILTER (WHERE a.kind = 'GIFT')::int AS gifts,
      SUM(a.points)::int AS score,
      (SELECT COUNT(*) FROM guild_members m JOIN users mu ON mu.id = m."userId"
        WHERE m."guildId" = g.id AND NOT mu."isBot")::int AS "playerCount"
    FROM guild_activities a JOIN guilds g ON g.id = a."guildId"
    JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
    WHERE a."createdAt" >= ${week.start} AND a."createdAt" < ${week.end}
      AND NOT g."isHouse"
    GROUP BY g.id, g.name ORDER BY score DESC, g.id ASC
  `);
  return {
    entries,
    weekStart: week.start.toISOString(),
    weekEnd: week.end.toISOString(),
    resetInMs: week.resetInMs,
    refreshedAt: new Date(now).toISOString(),
  };
}

/** Who brought this guild at least one point that week: the players its prize goes to. */
export function weekScorers(
  db: Prisma.TransactionClient,
  guildId: string,
  week: { start: Date; end: Date },
) {
  return db.$queryRaw<Array<{ userId: string }>>(Prisma.sql`
    SELECT a."userId" FROM guild_activities a
    JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
    WHERE a."guildId" = ${guildId}
      AND a."createdAt" >= ${week.start} AND a."createdAt" < ${week.end}
    GROUP BY a."userId" HAVING SUM(a.points) >= 1
  `);
}

export interface WeeklyWinner {
  guildId: string;
  name: string;
  place: number;
  /** What each player who scored for the guild received. */
  coins: number;
}

/** The guilds paid for the week before this one, best first. Empty until that week is settled. */
export async function lastWeekWinners(now = Date.now()): Promise<WeeklyWinner[]> {
  const previous = guildWeek(guildWeek(now).start.getTime() - 1);
  const season = await prisma.guildSeason.findUnique({
    where: { month: `week:${previous.key}` },
    select: { payouts: true },
  });
  const payouts = (season?.payouts ?? []) as unknown as Omit<WeeklyWinner, 'name'>[];
  if (payouts.length === 0) return [];
  const guilds = await prisma.guild.findMany({
    where: { id: { in: payouts.map((payout) => payout.guildId) } },
    select: { id: true, name: true },
  });
  // A guild closed since then has no name left to show.
  return payouts.flatMap(({ guildId, place, coins }) => {
    const name = guilds.find((guild) => guild.id === guildId)?.name;
    return name ? [{ guildId, name, place, coins }] : [];
  });
}

/** Settles dated events, never clears counters belonging to a new week. */
export async function settleGuildWeek(now = Date.now()) {
  const previous = guildWeek(guildWeek(now).start.getTime() - 1);
  const key = `week:${previous.key}`;
  return retryPayout(() =>
    prisma.$transaction(
      async (tx) => {
        const settled = await tx.guildSeason.findUnique({ where: { month: key } });
        if (settled) return { alreadySettled: true, week: previous.key, payouts: settled.payouts };
        // The marker first: a second tick waits for it, then finds the week settled.
        await tx.guildSeason.create({ data: { month: key } });
        const { entries } = await weeklyGuildBoard(tx, previous.start.getTime());
        const payouts = [];
        // Places go to the best guilds with enough players; smaller ones are skipped.
        const eligible = entries.filter(
          (entry) => (entry.playerCount ?? 0) >= WEEKLY_REWARD_MIN_PLAYERS,
        );
        for (const [index, entry] of eligible.slice(0, 3).entries()) {
          const coins = WEEKLY_GUILD_REWARDS[index]!;
          // Paid to everyone who scored for this guild during the week, even
          // if they have left it since; members who scored nothing get nothing.
          const scorers = await weekScorers(tx, entry.guildId, previous);
          await tx.user.updateMany({
            where: { id: { in: scorers.map((s) => s.userId) } },
            data: {
              coins: { increment: coins },
              coinReason: coinReason('guild_weekly', entry.guildId),
            },
          });
          payouts.push({
            guildId: entry.guildId,
            place: index + 1,
            coins,
            members: scorers.length,
          });
        }
        await tx.guildSeason.update({ where: { month: key }, data: { payouts } });
        return { alreadySettled: false, week: previous.key, payouts };
      },
      { timeout: 60_000 },
    ),
  );
}
