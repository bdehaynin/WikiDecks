/**
 * app/api/friends/request/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/friends/request` - ask another player to be friends.
 *
 * Body: `{ "userId": "…", "invite"?: "…" }`. `invite` is the code of that
 * player's own invite link: they asked first, so it is accepted at once. One friendship per pair: an
 * existing ACCEPTED row conflicts, an outgoing PENDING conflicts, a reverse
 * PENDING auto-accepts (both players evidently want it) instead of piling up
 * a second row, and a REJECTED row revives to PENDING so re-requests never
 * collide with the ordered-pair unique constraint.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isSuspended } from '@/lib/moderation';
import { relationshipWith, validateFriendRequest } from '@/lib/social';
import { blockBetween, lockPlayerPair, UNBLOCK_FIRST_MESSAGE } from '@/lib/server/blocks';
import { isFriendInvite } from '@/lib/server/friend-invite';
import { pushFriendAccepted, pushFriendRequest } from '@/lib/server/friend-push';
import { readBody } from '@/lib/server/read-body';
import { friendAlertLimiter, SharedRateLimiter } from '@/lib/server/shared-rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Far more than anyone adds by hand, far less than a script sends to every player. */
const requestLimiter = new SharedRateLimiter('friend-request', 30, 60 * 60 * 1000);

/** A link passed around further than friends goes back to asking, like any other player. */
const INVITED_FRIENDS_PER_DAY = 10;

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Called once the friendship is saved, never from inside the transaction. */
async function tellOther(news: 'request' | 'accepted' | null, userId: string, otherId: string) {
  if (news === 'request' && (await friendAlertLimiter.attempt(`${userId}:${otherId}`)).allowed) {
    await pushFriendRequest(userId, otherId);
  }
  if (news === 'accepted') await pushFriendAccepted(userId, otherId);
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to add friends.', 401);
  }

  let body: { userId?: unknown; invite?: unknown };
  try {
    body = (await readBody(request)) as { userId?: unknown; invite?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const otherId = typeof body.userId === 'string' ? body.userId : '';
  if (!otherId) return fail('userId is required.', 400);
  if (otherId === userId) return fail('You cannot befriend yourself.', 400);

  try {
    if (!(await requestLimiter.attempt(userId)).allowed) {
      return fail('That is a lot of friend requests. Try again in an hour.', 429);
    }
    const other = await prisma.user.findUnique({
      where: { id: otherId },
      select: {
        id: true,
        username: true,
        isHouse: true,
        isBot: true,
        suspendedAt: true,
        suspendedUntil: true,
      },
    });
    if (!other) return fail('Player not found.', 404);
    if (other.isHouse) {
      return fail(`${other.username} is run by the game and can't be added as a friend.`, 403, {
        code: 'HOUSE_ACCOUNT',
      });
    }
    if (isSuspended(other)) return fail('This player is not available right now.', 403);
    // A player run by the game accepts a friend request at once.
    const acceptsAtOnce = other.isBot;
    const invited =
      isFriendInvite(body.invite, otherId) &&
      (await prisma.friendship.count({
        where: {
          requesterId: otherId,
          status: 'ACCEPTED',
          createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      })) < INVITED_FRIENDS_PER_DAY;

    let news: 'request' | 'accepted' | null = null;
    const response = await prisma.$transaction(async (tx) => {
      news = null;
      // Both request directions share a transaction-scoped lock. The database
      // unique key covers ordered pairs only, so it cannot prevent A→B and
      // B→A inserting mirror rows when both initially see no relationship.
      await lockPlayerPair(tx, userId, otherId);
      const block = await blockBetween(userId, otherId, tx);
      if (block === 'mine') return fail(UNBLOCK_FIRST_MESSAGE, 403);
      if (block) return fail(`${other.username} is not taking friend requests.`, 403);
      const rows = await tx.friendship.findMany({
        where: {
          OR: [
            { requesterId: userId, addresseeId: otherId },
            { requesterId: otherId, addresseeId: userId },
          ],
        },
      });
      const relationship = relationshipWith(userId, otherId, rows);

      // They sent the invitation, so they are the one who asked: the bell then
      // tells them it was accepted.
      // After a refusal or an ended friendship, the link only asks.
      if (invited && (relationship.kind === 'none' || relationship.kind === 'pending_outgoing')) {
        const friendship = { requesterId: otherId, addresseeId: userId, status: 'ACCEPTED' };
        const { id } =
          relationship.kind === 'none'
            ? await tx.friendship.create({ data: friendship, select: { id: true } })
            : await tx.friendship.update({
                where: { id: relationship.friendshipId },
                data: { ...friendship, createdAt: new Date() },
                select: { id: true },
              });
        news = 'accepted';
        return NextResponse.json({ friendshipId: id, status: 'ACCEPTED' }, { status: 201 });
      }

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
      // of colliding with the ordered-pair unique constraint. Reset its
      // direction so the player receiving this new request must consent,
      // even if they were the requester of the old rejected request.
      if (relationship.kind === 'rejected') {
        const status = acceptsAtOnce ? 'ACCEPTED' : 'PENDING';
        const revived = await tx.friendship.updateMany({
          where: { id: relationship.friendshipId, status: 'REJECTED' },
          // Dated today, or the bell shows it as old news.
          data: { status, requesterId: userId, addresseeId: otherId, createdAt: new Date() },
        });
        if (revived.count > 0) {
          return NextResponse.json(
            { friendshipId: relationship.friendshipId, status },
            { status: 200 },
          );
        }
      }

      // Reverse pending: accept it rather than storing a mirror row.
      if (relationship.kind === 'pending_incoming') {
        const accepted = await tx.friendship.updateMany({
          where: { id: relationship.friendshipId, status: 'PENDING' },
          data: { status: 'ACCEPTED' },
        });
        if (accepted.count === 0) return fail('That request is already settled.', 410);
        news = 'accepted';
        return NextResponse.json(
          { friendshipId: relationship.friendshipId, status: 'ACCEPTED', autoAccepted: true },
          { status: 200 },
        );
      }

      const status = acceptsAtOnce ? 'ACCEPTED' : 'PENDING';
      const created = await tx.friendship.create({
        data: { requesterId: userId, addresseeId: otherId, status },
        select: { id: true },
      });
      // A request sent again after a no stays in the bell, without a push.
      if (!acceptsAtOnce) news = 'request';
      return NextResponse.json({ friendshipId: created.id, status }, { status: 201 });
    });
    await tellOther(news, userId, otherId);
    return response;
  } catch (error) {
    // Unique-constraint race: a mirror request landed between the check and
    // the insert. Report it as a normal conflict rather than a 500.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      return fail('A request between you two already exists.', 409, {
        code: 'ALREADY_PENDING',
      });
    }
    console.error('[friends/request] failed:', error);
    return fail('Could not send the friend request.', 500);
  }
}
