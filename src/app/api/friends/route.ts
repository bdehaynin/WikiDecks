/**
 * app/api/friends/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/friends` - the caller's social graph in three buckets.
 *
 * `friends` (mutual, with online status), `incoming` (awaiting their
 * answer), `outgoing` (awaiting the other side), and on the first page `known`: friends of
 * friends. Usernames resolve inline; no second round-trip needed.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { friendInviteCode } from '@/lib/server/friend-invite';
import { friendsOfFriends } from '@/lib/server/friends-of-friends';
import { friendsOf, friendUserSelect, FRIEND_LIST_PAGE_SIZE } from '@/lib/server/social';
import { withRelated } from '@/lib/server/with-related';
import { toAvatarCardView } from '@/lib/avatar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type FriendListKind = 'friends' | 'incoming' | 'outgoing';

function pageCursor(searchParams: URLSearchParams, kind: FriendListKind): string | null | false {
  const value = searchParams.get(`${kind}Cursor`);
  if (value === null || value === '') return null;
  return value.length <= 128 ? value : false;
}

function nextCursor<T extends { id: string }>(rows: T[]): string | null {
  return rows.length > FRIEND_LIST_PAGE_SIZE ? (rows[FRIEND_LIST_PAGE_SIZE - 1]?.id ?? null) : null;
}

/** The list of friends matters more: it is shown even when this fails. */
async function knownThrough(userId: string, friends: Array<{ userId: string }>) {
  try {
    return await friendsOfFriends(
      userId,
      friends.map((friend) => friend.userId),
    );
  } catch (error) {
    console.error('[friends] friends of friends failed:', error);
    return [];
  }
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see friends.' }, { status: 401 });
  }

  const searchParams = new URL(request.url).searchParams;
  const friendsCursor = pageCursor(searchParams, 'friends');
  const incomingCursor = pageCursor(searchParams, 'incoming');
  const outgoingCursor = pageCursor(searchParams, 'outgoing');
  if (friendsCursor === false || incomingCursor === false || outgoingCursor === false) {
    return NextResponse.json({ error: 'Invalid friends cursor.' }, { status: 400 });
  }

  try {
    const [friendsPage, incomingRows, outgoingRows] = await Promise.all([
      friendsOf(userId, friendsCursor),
      prisma.friendship.findMany({
        where: { addresseeId: userId, status: 'PENDING' },
        include: { requester: { select: friendUserSelect } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...(incomingCursor ? { cursor: { id: incomingCursor }, skip: 1 } : {}),
        take: FRIEND_LIST_PAGE_SIZE + 1,
      }),
      prisma.friendship.findMany({
        where: { requesterId: userId, status: 'PENDING' },
        include: { addressee: { select: friendUserSelect } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...(outgoingCursor ? { cursor: { id: outgoingCursor }, skip: 1 } : {}),
        take: FRIEND_LIST_PAGE_SIZE + 1,
      }),
    ]);
    const incoming = incomingRows.slice(0, FRIEND_LIST_PAGE_SIZE);
    const outgoing = outgoingRows.slice(0, FRIEND_LIST_PAGE_SIZE);
    const firstPage = !friendsCursor && !incomingCursor && !outgoingCursor;

    return NextResponse.json({
      inviteCode: friendInviteCode(userId),
      friends: friendsPage.friends,
      incoming: withRelated(incoming, 'requester').map((row) => ({
        friendshipId: row.id,
        userId: row.requester.id,
        username: row.requester.username,
        avatar: row.requester.avatar,
        avatarCard: toAvatarCardView(row.requester),
        createdAt: row.createdAt.toISOString(),
      })),
      outgoing: withRelated(outgoing, 'addressee').map((row) => ({
        friendshipId: row.id,
        userId: row.addressee.id,
        username: row.addressee.username,
        avatar: row.addressee.avatar,
        avatarCard: toAvatarCardView(row.addressee),
        createdAt: row.createdAt.toISOString(),
      })),
      known: firstPage ? await knownThrough(userId, friendsPage.friends) : [],
      nextCursors: {
        friends: friendsPage.nextCursor,
        incoming: nextCursor(incomingRows),
        outgoing: nextCursor(outgoingRows),
      },
    });
  } catch (error) {
    console.error('[friends] list failed:', error);
    return NextResponse.json({ error: 'Could not load friends.' }, { status: 500 });
  }
}
