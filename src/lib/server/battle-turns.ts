/**
 * lib/server/battle-turns.ts
 * ---------------------------------------------------------------------------
 * The part of a battle that a list shows. A battle's full record (decks,
 * questions, every turn) weighs 7 to 14 kB and lists are read all day long, so
 * the database sends only the few fields that the list needs.
 */

import { prisma } from '@/lib/prisma';
import type { FinishedBattle } from '@/lib/recent-battles';
import type { TurnState } from '@/lib/wiki-battle';

/** Who has to play, and who won. */
export async function readTurnStates(battleIds: string[]): Promise<Map<string, TurnState>> {
  if (battleIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ id: string; state: TurnState }>>`
    SELECT b."id", jsonb_build_object(
      'turnUserId', b."state"->'turnUserId',
      'winnerId', b."state"->'winnerId',
      'pending', CASE WHEN jsonb_typeof(b."state"->'pending') = 'object'
        THEN jsonb_build_object('attackerId', b."state"->'pending'->'attackerId') END,
      'players', (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', p.value->'id',
            'deck', jsonb_build_object('length', jsonb_array_length(p.value->'deck'))
          ) ORDER BY p.position
        )
        FROM jsonb_array_elements(b."state"->'players') WITH ORDINALITY AS p(value, position)
      )
    ) AS "state"
    FROM "wiki_battles" b
    WHERE b."id" = ANY(${battleIds})
  `;
  return new Map(rows.map((row) => [row.id, row.state]));
}

/** Each player's health and every attack, without the decks, questions and pictures. */
export async function readFinishedBattles(
  battleIds: string[],
): Promise<Map<string, FinishedBattle>> {
  if (battleIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ id: string; state: FinishedBattle }>>`
    SELECT b."id", jsonb_build_object(
      'winnerId', b."state"->'winnerId',
      'reason', b."state"->'reason',
      'players', (
        SELECT COALESCE(jsonb_agg(p.value - 'deck' - 'used' ORDER BY p.position), '[]')
        FROM jsonb_array_elements(b."state"->'players') WITH ORDINALITY AS p(value, position)
      ),
      'history', (
        SELECT COALESCE(jsonb_agg(
          (t.value - 'review') || jsonb_build_object('card', jsonb_build_object(
            'title', t.value->'card'->'title',
            'isSensitive', t.value->'card'->'isSensitive'
          )) ORDER BY t.position
        ), '[]')
        FROM jsonb_array_elements(b."state"->'history') WITH ORDINALITY AS t(value, position)
      )
    ) AS "state"
    FROM "wiki_battles" b
    WHERE b."id" = ANY(${battleIds})
  `;
  return new Map(rows.map((row) => [row.id, row.state]));
}
