/**
 * lib/server/blocks.ts
 * ---------------------------------------------------------------------------
 * Blocking another player. While either one has blocked the other, no message,
 * challenge or friend request passes between them; blocking also ends their
 * friendship and the trade offers and guild invitations waiting between them
 * (these are for friends only), withdraws their unanswered battle challenges,
 * marks the blocked player's unread messages as read, and hides the blocked player's guild chat from
 * the one who blocked. The blocked player is never told.
 */

import 'server-only';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { TRADE_CANCELLED, TRADE_PENDING } from '@/lib/trades';

type Db = Prisma.TransactionClient | typeof prisma;

export const UNBLOCK_FIRST_MESSAGE = 'You blocked this player. Unblock them first.';

/** Who blocked whom: `mine` when `selfId` did, `theirs` when only the other did. */
export async function blockBetween(
  selfId: string,
  otherId: string,
  db: Db = prisma,
): Promise<'mine' | 'theirs' | null> {
  const rows = await db.userBlock.findMany({
    where: {
      OR: [
        { blockerId: selfId, blockedId: otherId },
        { blockerId: otherId, blockedId: selfId },
      ],
    },
    select: { blockerId: true },
  });
  if (rows.length === 0) return null;
  return rows.some((row) => row.blockerId === selfId) ? 'mine' : 'theirs';
}

/**
 * Friend requests take the same lock, so a request sent while the block is
 * being recorded cannot leave a friendship behind it.
 */
export async function lockPlayerPair(
  tx: Prisma.TransactionClient,
  a: string,
  b: string,
): Promise<void> {
  const pairKey = JSON.stringify([a, b].sort());
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${pairKey}, 0))`;
}

export async function blockPlayer(
  blockerId: string,
  blockedId: string,
): Promise<'ok' | 'not_found'> {
  return prisma.$transaction(async (tx) => {
    const other = await tx.user.findUnique({ where: { id: blockedId }, select: { isHouse: true } });
    if (!other || other.isHouse) return 'not_found';
    await lockPlayerPair(tx, blockerId, blockedId);
    await tx.userBlock.createMany({ data: [{ blockerId, blockedId }], skipDuplicates: true });
    await tx.friendship.deleteMany({
      where: {
        OR: [
          { requesterId: blockerId, addresseeId: blockedId },
          { requesterId: blockedId, addresseeId: blockerId },
        ],
      },
    });
    await tx.trade.updateMany({
      where: {
        status: TRADE_PENDING,
        OR: [
          { senderId: blockerId, receiverId: blockedId },
          { senderId: blockedId, receiverId: blockerId },
        ],
      },
      data: { status: TRADE_CANCELLED, resolvedAt: new Date() },
    });
    // An unanswered challenge goes; a battle under way is played out.
    await tx.wikiBattle.updateMany({
      where: {
        status: 'pending',
        OR: [
          { challengerId: blockerId, opponentId: blockedId },
          { challengerId: blockedId, opponentId: blockerId },
        ],
      },
      data: { status: 'cancelled' },
    });
    await tx.directMessage.updateMany({
      where: { senderId: blockedId, receiverId: blockerId, readAt: null },
      data: { readAt: new Date() },
    });
    await tx.guildInvitation.deleteMany({
      where: {
        OR: [
          { inviterId: blockerId, inviteeId: blockedId },
          { inviterId: blockedId, inviteeId: blockerId },
        ],
      },
    });
    return 'ok';
  });
}

export async function unblockPlayer(blockerId: string, blockedId: string): Promise<void> {
  await prisma.userBlock.deleteMany({ where: { blockerId, blockedId } });
}

export async function blockedPlayers(
  blockerId: string,
): Promise<Array<{ userId: string; username: string }>> {
  const rows = await prisma.userBlock.findMany({
    where: { blockerId },
    orderBy: { createdAt: 'desc' },
    take: 200,
    select: { blocked: { select: { id: true, username: true } } },
  });
  return rows.map(({ blocked }) => ({ userId: blocked.id, username: blocked.username }));
}
