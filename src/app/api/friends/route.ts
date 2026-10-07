/**
 * app/api/friends/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/friends` — the caller's social graph in three buckets.
 *
 * `friends` (mutual, with online status), `incoming` (awaiting their
 * answer), `outgoing` (awaiting the other side). Usernames resolve inline;
 * no second round-trip needed.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { friendsOf } from '@/lib/server/social';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see friends.' }, { status: 401 });
  }

  try {
    const [friends, incoming, outgoing] = await Promise.all([
      friendsOf(userId),
      prisma.friendship.findMany({
        where: { addresseeId: userId, status: 'PENDING' },
        include: { requester: { select: { id: true, username: true, avatar: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.friendship.findMany({
        where: { requesterId: userId, status: 'PENDING' },
        include: { addressee: { select: { id: true, username: true, avatar: true } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return NextResponse.json({
      friends,
      incoming: incoming.map((row) => ({
        friendshipId: row.id,
        userId: row.requester.id,
        username: row.requester.username,
        avatar: row.requester.avatar,
        createdAt: row.createdAt.toISOString(),
      })),
      outgoing: outgoing.map((row) => ({
        friendshipId: row.id,
        userId: row.addressee.id,
        username: row.addressee.username,
        avatar: row.addressee.avatar,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('[friends] list failed:', error);
    return NextResponse.json({ error: 'Could not load friends.' }, { status: 500 });
  }
}
