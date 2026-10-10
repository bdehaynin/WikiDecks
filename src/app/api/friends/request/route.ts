/**
 * app/api/friends/request/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/friends/request` - ask another player to be friends.
 *
 * Body: `{ "userId": "…" }`. One friendship per pair: an
 * existing ACCEPTED row conflicts, an outgoing PENDING conflicts, a reverse
 * PENDING auto-accepts (both players evidently want it) instead of piling up
 * a second row, and a REJECTED row revives to PENDING so re-requests never
 * collide with the ordered-pair unique constraint.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { relationshipWith, validateFriendRequest } from '@/lib/social';
import { relationshipRows } from '@/lib/server/social';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to add friends.', 401);
  }

  let body: { userId?: unknown };
  try {
    body = (await request.json()) as { userId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const otherId = typeof body.userId === 'string' ? body.userId : '';
  if (!otherId) return fail('userId is required.', 400);
  if (otherId === userId) return fail('You cannot befriend yourself.', 400);

  try {
    const other = await prisma.user.findUnique({
      where: { id: otherId },
      select: { id: true, username: true },
    });
    if (!other) return fail('Player not found.', 404);

    const rows = await relationshipRows(userId, otherId);
    const relationship = relationshipWith(userId, otherId, rows);

    const valid = validateFriendRequest(userId, otherId, relationship);
    if (!valid.ok) {
      if (valid.reason === 'SELF') return fail('You cannot befriend yourself.', 400);
      if (valid.reason === 'ALREADY_FRIENDS') {
        return fail(`You are already friends with ${other.username}.`, 409, {
          code: 'ALREADY_FRIENDS',
        });
      }
      return fail('A request to them is already pending.', 409, { code: 'ALREADY_PENDING' });
    }

    // A rejected request can be sent again: revive the settled row instead
    // of colliding with the ordered-pair unique constraint. Works either
    // way round - reviving my row re-asks them, reviving their row
    // re-opens it for my answer.
    if (relationship.kind === 'rejected') {
      const revived = await prisma.friendship.updateMany({
        where: { id: relationship.friendshipId, status: 'REJECTED' },
        data: { status: 'PENDING' },
      });
      if (revived.count > 0) {
        return NextResponse.json(
          { friendshipId: relationship.friendshipId, status: 'PENDING' },
          { status: 200 },
        );
      }
    }

    // Reverse pending: accept it rather than storing a mirror row.
    if (relationship.kind === 'pending_incoming') {
      const accepted = await prisma.friendship.updateMany({
        where: { id: relationship.friendshipId, status: 'PENDING' },
        data: { status: 'ACCEPTED' },
      });
      if (accepted.count === 0) return fail('That request is already settled.', 410);
      return NextResponse.json(
        { friendshipId: relationship.friendshipId, status: 'ACCEPTED', autoAccepted: true },
        { status: 200 },
      );
    }

    const created = await prisma.friendship.create({
      data: { requesterId: userId, addresseeId: otherId, status: 'PENDING' },
      select: { id: true },
    });
    return NextResponse.json({ friendshipId: created.id, status: 'PENDING' }, { status: 201 });
  } catch (error) {
    // Unique-constraint race: a mirror request landed between the check and
    // the insert. Report it as a normal conflict rather than a 500.
    if (error instanceof Error && error.message.includes('Unique constraint')) {
      return fail('A request between you two already exists.', 409, {
        code: 'ALREADY_PENDING',
      });
    }
    console.error('[friends/request] failed:', error);
    return fail('Could not send the friend request.', 500);
  }
}
