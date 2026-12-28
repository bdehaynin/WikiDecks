/**
 * lib/server/battle-record.ts
 * ---------------------------------------------------------------------------
 * One player's win record in the 1v1 battles on /battle.
 *
 * Achievements (battle wins and win streaks), the profile and the Hall of Fame
 * score read this, so a battle counts on the same terms as its guild and
 * weekly points (`wiki-battles.ts`): a forfeit before the first attack scores
 * for nobody, so it is neither a win nor a streak-breaking loss. Players run
 * by the game never claim achievements and are left off the Hall of Fame.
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

/** How many recent outcomes the streak achievements look at. */
export const RECENT_BATTLE_LIMIT = 30;

export interface BattleRecord {
  wins: number;
  /** Most-recent-first outcomes (true = won), for win streaks. */
  recent: boolean[];
}

export async function collectBattleRecord(userId: string): Promise<BattleRecord> {
  const [wins, recent] = await Promise.all([
    prisma.$queryRaw<{ wins: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS wins FROM wiki_battles
        WHERE "scoredWinnerId" = ${userId}
      `),
    prisma.$queryRaw<{ winnerId: string }[]>(Prisma.sql`
        SELECT "scoredWinnerId" AS "winnerId" FROM wiki_battles
        WHERE ("challengerId" = ${userId} OR "opponentId" = ${userId})
          AND "scoredWinnerId" IS NOT NULL
        ORDER BY "updatedAt" DESC
        LIMIT ${RECENT_BATTLE_LIMIT}
      `),
  ]);
  return {
    wins: wins[0]?.wins ?? 0,
    recent: recent.map((battle) => battle.winnerId === userId),
  };
}

export interface BattleTotals {
  /** Battles finished, on the same terms as `won`. */
  played: number;
  /** Battles won: the same count as `collectBattleRecord(...).wins`. */
  won: number;
}

/** Lifetime played and won counts for the profile. */
export async function collectBattleTotals(userId: string): Promise<BattleTotals> {
  const [totals] = await prisma.$queryRaw<{ played: number; won: number }[]>(Prisma.sql`
    SELECT
      COUNT(*) FILTER (WHERE counted OR "scoredWinnerId" IS NOT NULL)::int AS played,
      COUNT(*) FILTER (WHERE "scoredWinnerId" = ${userId})::int AS won
    FROM wiki_battles
    WHERE ("challengerId" = ${userId} OR "opponentId" = ${userId})
  `);
  return { played: totals?.played ?? 0, won: totals?.won ?? 0 };
}
