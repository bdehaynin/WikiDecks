/**
 * lib/server/battle-record.ts
 * ---------------------------------------------------------------------------
 * One player's 1v1 win record across every battle system the game has run:
 * legacy duels, tactical duels and the current wiki battles on /battle.
 *
 * Achievements (battle wins and win streaks) and the Hall of Fame score read
 * this, so a wiki battle counts on the same terms as its guild and weekly
 * points (`wiki-battles.ts`): a forfeit before the first attack scores for
 * nobody, so it is neither a win nor a streak-breaking loss. Players run by
 * the game never claim achievements and are left off the Hall of Fame.
 */

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * Predicate on `wiki_battles` rows: a finished battle with a winner that
 * scored (not a forfeit before the first attack). Mirrors `battleCoins`.
 */
export const SCORED_WIKI_BATTLE_SQL = Prisma.sql`status = 'completed'
  AND state->>'winnerId' IS NOT NULL
  AND NOT (
    state->>'reason' = 'forfeit'
    AND jsonb_array_length(COALESCE(state->'history', '[]'::jsonb)) = 0
  )`;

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
  const [legacyWins, legacyRecent, tacticalWins, tacticalRecent, wikiWins, wikiRecent] =
    await Promise.all([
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
        WHERE state->>'winnerId' = ${userId} AND ${SCORED_WIKI_BATTLE_SQL}
      `),
      prisma.$queryRaw<{ winnerId: string; at: Date }[]>(Prisma.sql`
        SELECT state->>'winnerId' AS "winnerId", "updatedAt" AS at FROM wiki_battles
        WHERE ("challengerId" = ${userId} OR "opponentId" = ${userId})
          AND ${SCORED_WIKI_BATTLE_SQL}
        ORDER BY "updatedAt" DESC
        LIMIT ${RECENT_BATTLE_LIMIT}
      `),
    ]);

  return {
    wins: legacyWins + tacticalWins + (wikiWins[0]?.wins ?? 0),
    recent: mergeRecentOutcomes([
      legacyRecent.map((duel) => ({ at: duel.createdAt, won: duel.winnerId === userId })),
      tacticalRecent.map((duel) => ({
        at: duel.resolvedAt ?? duel.updatedAt,
        won: duel.winnerId === userId,
      })),
      wikiRecent.map((battle) => ({ at: new Date(battle.at), won: battle.winnerId === userId })),
    ]),
  };
}
