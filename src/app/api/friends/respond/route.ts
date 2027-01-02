/**
 * app/api/friends/respond/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/friends/respond` - answer a pending request.
 *
 * Body: `{ "friendshipId": "…", "action": "ACCEPT" | "REJECT" }`. Addressee
 * only: the requester cannot accept their own request, and strangers cannot
 * answer anyone's.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { pushFriendAccepted } from '@/lib/server/friend-push';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to answer requests.', 401);
  }

  let body: { friendshipId?: unknown; action?: unknown };
  try {
    body = (await readBody(request)) as { friendshipId?: unknown; action?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const friendshipId = typeof body.friendshipId === 'string' ? body.friendshipId : '';
  const action =
    body.action === 'ACCEPT' ? 'ACCEPTED' : body.action === 'REJECT' ? 'REJECTED' : null;
  if (!friendshipId) return fail('friendshipId is required.', 400);
  if (!action) return fail('action must be ACCEPT or REJECT.', 400);

  try {
    const updated = await prisma.friendship.updateMany({
      where: { id: friendshipId, addresseeId: userId, status: 'PENDING' },
      data: { status: action },
    });
    if (updated.count === 0) {
      const row = await prisma.friendship.findUnique({
        where: { id: friendshipId },
        select: { requesterId: true, addresseeId: true, status: true },
      });
      if (!row) return fail('Request not found.', 404);
      if (row.addresseeId !== userId) {
        return fail('Only the requested player can answer.', 403);
      }
      return fail('That request is already settled.', 410);
    }
    if (action === 'ACCEPTED') {
      const row = await prisma.friendship.findUnique({
        where: { id: friendshipId },
        select: { requesterId: true },
      });
      if (row) await pushFriendAccepted(userId, row.requesterId);
    }
    return NextResponse.json({ friendshipId, status: action });
  } catch (error) {
    console.error('[friends/respond] failed:', error);
    return fail('Could not answer the request.', 500);
  }
}
