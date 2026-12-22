import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { guildWeek } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import type { AvatarCardView } from '@/lib/avatar';
import {
  WEEKLY_BOARD_SIZE,
  weeklyPlayerReward,
  weeklyStanding,
  type WeeklyStanding,
} from '@/lib/weekly-board';
import { avatarCardSelect, toAvatarCardView } from '../avatar';
import { isTransactionConflict } from './transaction-errors';

export interface WeeklyPlayerRow {
  rank: number;
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  score: number;
}

export interface WeeklyPlayerBoard {
  weekStart: string;
  weekEnd: string;
  resetInMs: number;
  totalPlayers: number;
  /** Top of the board, then (when the viewer is further down) their neighbours. */
  players: WeeklyPlayerRow[];
  me: WeeklyStanding | null;
  /** The viewer's settled result for the week that just ended. */
  lastWeek: { weekKey: string; rank: number; score: number; coins: number } | null;
}

interface RankedRow {
  userId: string;
  score: number;
  rank: number;
  total: number;
}

/**
 * Weekly points per player, ranked. Rows are the top of the board plus, when
 * `viewerId` is ranked, the viewer and the two players either side, plus any
 * `includeUserIds` (the viewer's friends, for the Friends filter).
 */
async function rankedWeek(
  week: { start: Date; end: Date },
  viewerId: string | null,
  includeUserIds: readonly string[] = [],
) {
  const viewer = viewerId ?? '';
  const extra = [...includeUserIds];
  const rows = await prisma.$queryRaw<RankedRow[]>(Prisma.sql`
    WITH weekly AS (
      SELECT a."userId", SUM(a.points)::int AS score
      FROM player_activities a JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
      WHERE a.points > 0
        AND a."createdAt" >= ${week.start} AND a."createdAt" < ${week.end}
      GROUP BY a."userId"
    ), ranked AS (
      SELECT "userId", score, ROW_NUMBER() OVER (ORDER BY score DESC, "userId" ASC)::int AS rank
      FROM weekly
    ), me AS (SELECT rank FROM ranked WHERE "userId" = ${viewer})
    SELECT r."userId", r.score, r.rank, (SELECT COUNT(*) FROM ranked)::int AS total
    FROM ranked r
    WHERE r.rank <= ${WEEKLY_BOARD_SIZE}
      OR r.rank BETWEEN (SELECT rank FROM me) - 2 AND (SELECT rank FROM me) + 2
      OR r."userId" = ANY(${extra}::text[])
    ORDER BY r.rank
  `);
  return rows;
}

export async function getWeeklyPlayerBoard(
  viewerId: string | null,
  now = Date.now(),
  includeUserIds: readonly string[] = [],
): Promise<WeeklyPlayerBoard> {
  const week = guildWeek(now);
  const rows = await rankedWeek(week, viewerId, includeUserIds);
  const total = rows[0]?.total ?? 0;

  const users = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) } },
    select: {
      id: true,
      username: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarCard: { select: avatarCardSelect },
    },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  const players: WeeklyPlayerRow[] = rows.flatMap((row) => {
    const user = byId.get(row.userId);
    if (!user) return [];
    return [
      {
        rank: row.rank,
        userId: row.userId,
        username: user.username,
        avatar: user.avatar,
        avatarCard: toAvatarCardView(user),
        score: row.score,
      },
    ];
  });

  const mine = viewerId ? rows.find((row) => row.userId === viewerId) : undefined;
  const above = mine ? (rows.find((row) => row.rank === mine.rank - 1) ?? null) : null;
  const me = mine ? weeklyStanding(mine, above, total) : null;

  let lastWeek: WeeklyPlayerBoard['lastWeek'] = null;
  if (viewerId) {
    const previous = guildWeek(week.start.getTime() - 1);
    const result = await prisma.playerWeeklyResult.findUnique({
      where: { userId_weekKey: { userId: viewerId, weekKey: previous.key } },
      select: { rank: true, score: true, coins: true },
    });
    if (result) lastWeek = { weekKey: previous.key, ...result };
  }

  return {
    weekStart: week.start.toISOString(),
    weekEnd: week.end.toISOString(),
    resetInMs: week.resetInMs,
    totalPlayers: total,
    players,
    me,
    lastWeek,
  };
}

/**
 * Settle the week that just ended: rank everyone who scored, pay the rewards
 * and store each player's result. A `GuildSeason` marker makes a retried or
 * double-fired tick settle each week at most once.
 */
export async function settlePlayerWeek(now = Date.now()) {
  const previous = guildWeek(guildWeek(now).start.getTime() - 1);
  const marker = `players:week:${previous.key}`;
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          if (await tx.guildSeason.findUnique({ where: { month: marker } })) {
            return { alreadySettled: true, week: previous.key, participants: 0, coins: 0 };
          }
          const rows = await tx.$queryRaw<Array<{ userId: string; score: number; rank: number }>>(
            Prisma.sql`
              WITH weekly AS (
                SELECT a."userId", SUM(a.points)::int AS score
                FROM player_activities a
                JOIN users u ON u.id = a."userId" AND NOT u."guildScoringDisabled"
                WHERE a.points > 0
                  AND a."createdAt" >= ${previous.start} AND a."createdAt" < ${previous.end}
                GROUP BY a."userId"
              )
              SELECT "userId", score,
                ROW_NUMBER() OVER (ORDER BY score DESC, "userId" ASC)::int AS rank
              FROM weekly ORDER BY rank
            `,
          );
          const results = rows.map((row) => ({
            userId: row.userId,
            weekKey: previous.key,
            rank: row.rank,
            score: row.score,
            coins: weeklyPlayerReward(row.rank, rows.length, row.score),
          }));
          const byAmount = new Map<number, string[]>();
          for (const result of results) {
            if (result.coins <= 0) continue;
            byAmount.set(result.coins, [...(byAmount.get(result.coins) ?? []), result.userId]);
          }
          for (const [coins, ids] of byAmount) {
            await tx.user.updateMany({
              where: { id: { in: ids } },
              data: { coins: { increment: coins } },
            });
          }
          if (results.length > 0) {
            await tx.playerWeeklyResult.createMany({ data: results, skipDuplicates: true });
          }
          const paid = results.reduce((sum, result) => sum + result.coins, 0);
          await tx.guildSeason.create({
            data: {
              month: marker,
              payouts: { participants: results.length, rewarded: paid > 0, coins: paid },
            },
          });
          return {
            alreadySettled: false,
            week: previous.key,
            participants: results.length,
            coins: paid,
          };
        },
        { isolationLevel: 'Serializable', timeout: 60_000 },
      );
    } catch (error) {
      const uniqueRace =
        typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
      if (attempt >= 2 || (!isTransactionConflict(error) && !uniqueRace)) throw error;
    }
  }
}
