import { Prisma } from '@/generated/prisma/client';

type BattleCopyLockTx = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** Serialize card-economy mutations with battle starts and other copy changes. */
export async function lockUserCardRows(
  tx: BattleCopyLockTx,
  userCardIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(userCardIds)].sort();
  if (ids.length === 0) return;

  await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "user_cards"
    WHERE "id" IN (${Prisma.join(ids)})
    ORDER BY "id"
    FOR UPDATE
  `);
}

/**
 * Fielded copies cannot be traded, auctioned, crafted or consumed until a
 * match ends.
 */
export async function hasBattleLockedCopy(
  tx: BattleCopyLockTx,
  userCardIds: readonly string[],
  excludeReferenceId = '',
): Promise<boolean> {
  const ids = [...new Set(userCardIds)];
  if (ids.length === 0) return false;

  const reference = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id" FROM "wiki_battles"
    WHERE "cardIds" && ARRAY[${Prisma.join(ids)}]::text[]
      AND "status" IN ('deck_selection', 'active')
      AND "expiresAt" > CURRENT_TIMESTAMP AND "id" <> ${excludeReferenceId}
    UNION ALL
    SELECT "id" FROM "wiki_parties"
    WHERE "cardIds" && ARRAY[${Prisma.join(ids)}]::text[]
      AND "status" IN ('lobby', 'question', 'reveal')
      AND "expiresAt" > CURRENT_TIMESTAMP AND "id" <> ${excludeReferenceId}
    LIMIT 1
  `);
  return reference.length > 0;
}

/** Of these copies, the ones fielded in a match that has not ended. One question for them all. */
export async function battleLockedCopies(
  tx: BattleCopyLockTx,
  userCardIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(userCardIds)];
  if (ids.length === 0) return new Set();
  const fielded = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT UNNEST("cardIds") AS "id" FROM "wiki_battles"
    WHERE "cardIds" && ${ids}::text[]
      AND "status" IN ('deck_selection', 'active') AND "expiresAt" > CURRENT_TIMESTAMP
    UNION ALL
    SELECT UNNEST("cardIds") AS "id" FROM "wiki_parties"
    WHERE "cardIds" && ${ids}::text[]
      AND "status" IN ('lobby', 'question', 'reveal') AND "expiresAt" > CURRENT_TIMESTAMP
  `);
  const asked = new Set(ids);
  return new Set(fielded.map((row) => row.id).filter((id) => asked.has(id)));
}
