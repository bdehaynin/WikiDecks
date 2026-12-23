/**
 * app/api/friends/remove/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/friends/remove` - end a friendship (or withdraw a request).
 *
 * Body: `{ "friendshipId": "…" }`. Either side may remove: the row is
 * deleted outright, so a future request starts clean. Trade offers waiting
 * between the two are cancelled.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { TRADE_CANCELLED, TRADE_PENDING } from '@/lib/trades';
import { readBody } from '@/lib/server/read-body';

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

  let body: { friendshipId?: unknown };
  try {
    body = (await readBody(request)) as { friendshipId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const friendshipId = typeof body.friendshipId === 'string' ? body.friendshipId : '';
  if (!friendshipId) return fail('friendshipId is required.', 400);

  try {
    const removed = await prisma.$transaction(async (tx) => {
      const friendship = await tx.friendship.findFirst({
        where: { id: friendshipId, OR: [{ requesterId: userId }, { addresseeId: userId }] },
        select: { requesterId: true, addresseeId: true },
      });
      if (!friendship) return false;
      const { count } = await tx.friendship.deleteMany({ where: { id: friendshipId } });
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
    });
    if (!removed) return fail('Friendship not found.', 404);
    return NextResponse.json({ friendshipId, removed: true });
  } catch (error) {
    console.error('[friends/remove] failed:', error);
    return fail('Could not remove the friendship.', 500);
  }
}
