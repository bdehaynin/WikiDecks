import { Prisma } from '@/generated/prisma/client';

type BattleCopyLockTx = Pick<Prisma.TransactionClient, '$queryRaw' | 'tacticalDuel' | 'roomMember'>;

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
 * match ends. Ready room seats are locked too, so their selected cards cannot
 * change between readiness and the host's launch transaction.
 */
export async function hasBattleLockedCopy(
  tx: BattleCopyLockTx,
  userCardIds: readonly string[],
  excludeRoomId?: string,
): Promise<boolean> {
  const ids = [...new Set(userCardIds)];
  if (ids.length === 0) return false;

  const duel = await tx.tacticalDuel.findFirst({
    where: {
      status: 'ACTIVE',
      OR: [{ challengerDeck: { hasSome: ids } }, { opponentDeck: { hasSome: ids } }],
    },
    select: { id: true },
  });
  if (duel) return true;

  const roomSeat = await tx.roomMember.findFirst({
    where: {
      userCardId: { in: ids },
      ...(excludeRoomId ? { roomId: { not: excludeRoomId } } : {}),
      OR: [{ room: { status: 'ACTIVE' } }, { ready: true, room: { status: 'LOBBY' } }],
    },
    select: { id: true },
  });
  return Boolean(roomSeat);
}
