import { Prisma } from '@/generated/prisma/client';

type BattleCopyLockTx = Pick<Prisma.TransactionClient, '$queryRaw' | 'tacticalDuel' | 'roomMember'>;

/**
 * A tactical duel with no move for this long is abandoned: the player who
 * owes the next action forfeits (see `forfeitIdleTacticalDuel`), and its
 * copies stop counting as fielded even before that forfeit is recorded.
 */
export const TACTICAL_IDLE_FORFEIT_MS = 24 * 60 * 60 * 1000;

/** Oldest `updatedAt` an ACTIVE tactical duel can have and still lock copies. */
export function tacticalDuelLiveSince(nowMs = Date.now()): Date {
  return new Date(nowMs - TACTICAL_IDLE_FORFEIT_MS);
}

/** True when an ACTIVE tactical duel has gone a full forfeit window without a move. */
export function isTacticalDuelIdle(
  updatedAt: Date | null | undefined,
  nowMs = Date.now(),
): boolean {
  return updatedAt instanceof Date && updatedAt.getTime() <= nowMs - TACTICAL_IDLE_FORFEIT_MS;
}

/**
 * A group room round left open this long ends the room as scores stand
 * (see `finishIdleRoom`): one player who walked away must not hold everyone's
 * cards, and the room, forever.
 */
export const ROOM_IDLE_FINISH_MS = 30 * 60 * 1000;

/** Oldest `updatedAt` an ACTIVE group room can have and still lock copies. */
export function roomLiveSince(nowMs = Date.now()): Date {
  return new Date(nowMs - ROOM_IDLE_FINISH_MS);
}

/** True when an ACTIVE group room's round has been open a full idle window. */
export function isRoomIdle(updatedAt: Date | null | undefined, nowMs = Date.now()): boolean {
  return updatedAt instanceof Date && updatedAt.getTime() <= nowMs - ROOM_IDLE_FINISH_MS;
}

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
  excludeReferenceId = '',
): Promise<boolean> {
  const ids = [...new Set(userCardIds)];
  if (ids.length === 0) return false;

  const duel = await tx.tacticalDuel.findFirst({
    where: {
      status: 'ACTIVE',
      updatedAt: { gt: tacticalDuelLiveSince() },
      OR: [{ challengerDeck: { hasSome: ids } }, { opponentDeck: { hasSome: ids } }],
    },
    select: { id: true },
  });
  if (duel) return true;

  const roomSeat = await tx.roomMember.findFirst({
    where: {
      userCardId: { in: ids },
      ...(excludeRoomId ? { roomId: { not: excludeRoomId } } : {}),
      OR: [
        { room: { status: 'ACTIVE', updatedAt: { gt: roomLiveSince() } } },
        { ready: true, room: { status: 'LOBBY' } },
      ],
    },
    select: { id: true },
  });
  if (roomSeat) return true;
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
