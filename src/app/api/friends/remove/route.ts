/**
 * app/api/friends/remove/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/friends/remove` - end a friendship (or withdraw a request).
 *
 * Body: `{ "friendshipId": "…", "pendingOnly"?: true }`. `pendingOnly` withdraws a
 * request, and never ends a friendship accepted since the page was read. Either side may remove: the row is
 * deleted outright, so a future request starts clean. Trade offers waiting
 * between the two are cancelled.
 */

import { NextResponse } from 'next/server';

import type { Prisma } from '@/generated/prisma/client';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { TRADE_CANCELLED, TRADE_PENDING } from '@/lib/trades';
import { readBody } from '@/lib/server/read-body';
import { retryOnConflict } from '@/lib/server/transaction-errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to remove friends.', 401);
  }

  let body: { friendshipId?: unknown; pendingOnly?: unknown };
  try {
    body = (await readBody(request)) as { friendshipId?: unknown; pendingOnly?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const friendshipId = typeof body.friendshipId === 'string' ? body.friendshipId : '';
  if (!friendshipId) return fail('friendshipId is required.', 400);

  try {
    const remove = async (tx: Prisma.TransactionClient) => {
      const friendship = await tx.friendship.findFirst({
        where: { id: friendshipId, OR: [{ requesterId: userId }, { addresseeId: userId }] },
        select: { requesterId: true, addresseeId: true, status: true },
      });
      if (!friendship) return false;
      if (body.pendingOnly === true && friendship.status === 'ACCEPTED') return 'accepted' as const;
      // A friendship that ended reads as a refused request: an old invite link
      // then asks again instead of bringing the two back together at once.
      const { count } =
        friendship.status === 'ACCEPTED'
          ? await tx.friendship.updateMany({
              where: { id: friendshipId, status: 'ACCEPTED' },
              data: { status: 'REJECTED' },
            })
          : await tx.friendship.deleteMany({ where: { id: friendshipId } });
      // Trades are between friends only, so the offers waiting between the two go too.
      await tx.trade.updateMany({
        where: {
          status: TRADE_PENDING,
          OR: [
            { senderId: friendship.requesterId, receiverId: friendship.addresseeId },
            { senderId: friendship.addresseeId, receiverId: friendship.requesterId },
          ],
        },
        data: { status: TRADE_CANCELLED, resolvedAt: new Date() },
      });
      return count > 0;
    };
    // Serializable, as creating an offer is: one sent at the same moment cannot outlive the friendship.
    const removed = await retryOnConflict(() =>
      prisma.$transaction(remove, { isolationLevel: 'Serializable' }),
    );
    if (removed === 'accepted') {
      return fail('Your request was already accepted: you are friends now.', 409);
    }
    if (!removed) return fail('Friendship not found.', 404);
    return NextResponse.json({ friendshipId, removed: true });
  } catch (error) {
    console.error('[friends/remove] failed:', error);
    return fail('Could not remove the friendship.', 500);
  }
}
