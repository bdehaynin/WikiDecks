import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { guildWeek, WEEKLY_GUILD_REWARDS, WEEKLY_REWARD_MIN_PLAYERS } from '@/lib/guilds';
import { isTransactionConflict } from './transaction-errors';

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

/** Settles dated events, never clears counters belonging to a new week. */
export async function settleGuildWeek(now = Date.now()) {
  const previous = guildWeek(guildWeek(now).start.getTime() - 1);
  const key = `week:${previous.key}`;
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const settled = await tx.guildSeason.findUnique({ where: { month: key } });
          if (settled)
            return { alreadySettled: true, week: previous.key, payouts: settled.payouts };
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
            const scorers = await tx.$queryRaw<Array<{ userId: string }>>(Prisma.sql`
              SELECT a."userId" FROM guild_activities a
              JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
              WHERE a."guildId" = ${entry.guildId}
                AND a."createdAt" >= ${previous.start} AND a."createdAt" < ${previous.end}
              GROUP BY a."userId" HAVING SUM(a.points) >= 1
            `);
            await tx.user.updateMany({
              where: { id: { in: scorers.map((s) => s.userId) } },
              data: { coins: { increment: coins } },
            });
            payouts.push({
              guildId: entry.guildId,
              place: index + 1,
              coins,
              members: scorers.length,
            });
          }
          await tx.guildSeason.create({ data: { month: key, payouts } });
          return { alreadySettled: false, week: previous.key, payouts };
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      const uniqueRace =
        typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
      if (attempt >= 2 || (!isTransactionConflict(error) && !uniqueRace)) throw error;
    }
  }
}
