/**
 * lib/server/battle-record.ts
 * ---------------------------------------------------------------------------
 * One player's win record across every battle system the game has run:
 * legacy duels, tactical duels, the current 1v1 wiki battles on /battle and
 * group battles (rooms).
 *
 * Achievements (battle wins and win streaks) and the Hall of Fame score read
 * this, so a wiki battle counts on the same terms as its guild and weekly
 * points (`wiki-battles.ts`): a forfeit before the first attack scores for
 * nobody, so it is neither a win nor a streak-breaking loss. A group battle
 * is a win for whoever tops the room, as its victory points are. Players run by
 * the game never claim achievements and are left off the Hall of Fame.
 */

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * Two columns of `wiki_battles` that Postgres works out from the battle's state
 * whenever it is saved, so that counting never reads the states themselves (100 kB each):
 *
 * - `scoredWinnerId`: the winner of a finished battle that scored. Null for a forfeit
 *   before the first attack and for practice (against a player run by the game, past the
 *   daily paid ones), or achievements could be farmed on bots. Mirrors `battleCoins`.
 * - `counted`: a finished battle that is in both players' totals: not practice, and
 *   someone attacked.
 */

/**
 * Completed group battle rooms where someone scored, with the top score.
 * Topping the room (ties share first place, as in `payoutRoom`) is a win;
 * any other seat is a loss. A room where nobody scored counts for nobody.
 */
export const SCORED_GROUP_ROOMS_SQL = Prisma.sql`
  SELECT m."roomId", MAX(m.score) AS top, MAX(r."updatedAt") AS at
  FROM room_members m
  JOIN battle_rooms r ON r.id = m."roomId" AND r.status = 'COMPLETED'
  GROUP BY m."roomId"
  HAVING MAX(m.score) > 0`;

/** The same rooms, only those one player sat in: a personal record never reads everyone's. */
const scoredGroupRoomsOf = (userId: string) => Prisma.sql`
  SELECT m."roomId", MAX(m.score) AS top, MAX(r."updatedAt") AS at
  FROM room_members m
  JOIN battle_rooms r ON r.id = m."roomId" AND r.status = 'COMPLETED'
  WHERE m."roomId" IN (SELECT "roomId" FROM room_members WHERE "userId" = ${userId})
  GROUP BY m."roomId"
  HAVING MAX(m.score) > 0`;

/** How many recent outcomes the streak achievements look at. */
export const RECENT_BATTLE_LIMIT = 30;

export interface BattleOutcome {
  at: Date;
  won: boolean;
}

/** Merge per-system outcome lists into one most-recent-first list. */
export function mergeRecentOutcomes(
  lists: readonly (readonly BattleOutcome[])[],
  take = RECENT_BATTLE_LIMIT,
): boolean[] {
  return lists
    .flat()
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, take)
    .map((outcome) => outcome.won);
}

export interface BattleRecord {
  /** Battles won across all systems. */
  wins: number;
  /** Most-recent-first outcomes (true = won), for win streaks. */
  recent: boolean[];
}

export async function collectBattleRecord(userId: string): Promise<BattleRecord> {
  const [
    legacyWins,
    legacyRecent,
    tacticalWins,
    tacticalRecent,
    wikiWins,
    wikiRecent,
    groupRecent,
    groupWins,
  ] = await Promise.all([
    prisma.duel.count({ where: { winnerId: userId } }),
    prisma.duel.findMany({
      where: { challengerId: userId },
      select: { winnerId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: RECENT_BATTLE_LIMIT,
    }),
    prisma.tacticalDuel.count({ where: { winnerId: userId } }),
    prisma.tacticalDuel.findMany({
      where: { status: 'COMPLETED', OR: [{ challengerId: userId }, { opponentId: userId }] },
      select: { winnerId: true, resolvedAt: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: RECENT_BATTLE_LIMIT,
    }),
    prisma.$queryRaw<{ wins: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS wins FROM wiki_battles
        WHERE "scoredWinnerId" = ${userId}
      `),
    prisma.$queryRaw<{ winnerId: string; at: Date }[]>(Prisma.sql`
        SELECT "scoredWinnerId" AS "winnerId", "updatedAt" AS at FROM wiki_battles
        WHERE ("challengerId" = ${userId} OR "opponentId" = ${userId})
          AND "scoredWinnerId" IS NOT NULL
        ORDER BY "updatedAt" DESC
        LIMIT ${RECENT_BATTLE_LIMIT}
      `),
    prisma.$queryRaw<{ won: boolean; at: Date }[]>(Prisma.sql`
        WITH rooms AS (${scoredGroupRoomsOf(userId)})
        SELECT (m.score = rooms.top) AS won, rooms.at FROM room_members m
        JOIN rooms ON rooms."roomId" = m."roomId"
        WHERE m."userId" = ${userId}
        ORDER BY rooms.at DESC
        LIMIT ${RECENT_BATTLE_LIMIT}
      `),
    prisma.$queryRaw<{ wins: number }[]>(Prisma.sql`
        WITH rooms AS (${scoredGroupRoomsOf(userId)})
        SELECT COUNT(*)::int AS wins FROM room_members m
        JOIN rooms ON rooms."roomId" = m."roomId"
        WHERE m."userId" = ${userId} AND m.score = rooms.top
      `),
  ]);

  return {
    wins: legacyWins + tacticalWins + (wikiWins[0]?.wins ?? 0) + (groupWins[0]?.wins ?? 0),
    recent: mergeRecentOutcomes([
      legacyRecent.map((duel) => ({ at: duel.createdAt, won: duel.winnerId === userId })),
      tacticalRecent.map((duel) => ({
        at: duel.resolvedAt ?? duel.updatedAt,
        won: duel.winnerId === userId,
      })),
      wikiRecent.map((battle) => ({ at: new Date(battle.at), won: battle.winnerId === userId })),
      groupRecent.map((room) => ({ at: new Date(room.at), won: room.won })),
    ]),
  };
}

export interface BattleTotals {
  /** Battles finished across all systems, on the same terms as `wins`. */
  played: number;
  /** Battles won: the same count as `collectBattleRecord(...).wins`. */
  won: number;
}

/**
 * Lifetime played and won counts for the profile, on the same terms as the
 * achievements and the Hall of Fame: a wiki battle forfeited before the first
 * attack counts for nobody, and topping a group battle room is a win. Legacy
 * duels count once finished, on either side.
 */
export async function collectBattleTotals(userId: string): Promise<BattleTotals> {
  const [legacyPlayed, legacyWon, tacticalPlayed, tacticalWon, wiki, group] = await Promise.all([
    prisma.duel.count({
      where: { status: 'COMPLETED', OR: [{ challengerId: userId }, { opponentId: userId }] },
    }),
    prisma.duel.count({ where: { winnerId: userId } }),
    prisma.tacticalDuel.count({
      where: { status: 'COMPLETED', OR: [{ challengerId: userId }, { opponentId: userId }] },
    }),
    prisma.tacticalDuel.count({ where: { winnerId: userId } }),
    prisma.$queryRaw<{ played: number; won: number }[]>(Prisma.sql`
        SELECT
          COUNT(*) FILTER (WHERE counted OR "scoredWinnerId" IS NOT NULL)::int AS played,
          COUNT(*) FILTER (WHERE "scoredWinnerId" = ${userId})::int AS won
        FROM wiki_battles
        WHERE ("challengerId" = ${userId} OR "opponentId" = ${userId})
      `),
    prisma.$queryRaw<{ played: number; won: number }[]>(Prisma.sql`
        WITH rooms AS (${scoredGroupRoomsOf(userId)})
        SELECT COUNT(*)::int AS played,
          COUNT(*) FILTER (WHERE m.score = rooms.top)::int AS won
        FROM room_members m
        JOIN rooms ON rooms."roomId" = m."roomId"
        WHERE m."userId" = ${userId}
      `),
  ]);

  return {
    played: legacyPlayed + tacticalPlayed + (wiki[0]?.played ?? 0) + (group[0]?.played ?? 0),
    won: legacyWon + tacticalWon + (wiki[0]?.won ?? 0) + (group[0]?.won ?? 0),
  };
}
