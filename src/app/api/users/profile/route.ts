/**
 * app/api/users/profile/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/profile?userId=…` - another player's public showcase.
 *
 * Same shape as `/api/profile` (one implementation, no drift) but safe to
 * link from leaderboards and guild rosters: coins and email never leave the
 * server regardless - the builder simply never selects them.
 */

import { getCurrentUserId } from '@/lib/auth/session';
import { canViewProfile } from '@/lib/server/profile-access';
import { NextResponse } from 'next/server';

import { getPlayerProfile } from '@/lib/server/profile';
import { prisma } from '@/lib/prisma';
import { tieShown } from '@/lib/social';
import { friendRecord } from '@/lib/server/friend-record';
import { contactWith, relationshipRows } from '@/lib/server/social';

/** The signed-in viewer's tie to this player and how they may reach them, for the action buttons. */
async function viewerTie(viewerId: string | null, userId: string) {
  if (!viewerId || viewerId === userId) {
    return { relationship: null, contact: null, record: null };
  }
  const [{ blocked, message, challenge }, rows] = await Promise.all([
    contactWith(viewerId, userId),
    relationshipRows(viewerId, userId),
  ]);
  const relationship = blocked ? 'blocked' : tieShown(viewerId, userId, rows);
  const friends = rows.find((row) => row.status === 'ACCEPTED');
  return {
    relationship,
    // The row last changed when the request was accepted.
    record:
      relationship === 'friends' && friends
        ? await friendRecord(viewerId, userId, friends.updatedAt)
        : null,
    contact: { message: message.ok, challenge: challenge.ok },
  };
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = new URL(request.url).searchParams.get('userId')?.trim() ?? '';
  if (!userId) {
    return NextResponse.json({ error: 'userId is required.' }, { status: 400 });
  }

  try {
    const viewerId = await getCurrentUserId();
    if (!(await canViewProfile(userId, viewerId))) {
      // A private profile still shows who it is, so a visitor can send a
      // friend request; nothing else about the player leaves the server.
      const owner = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true },
      });
      if (!owner) return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
      return NextResponse.json(
        {
          error: 'This profile is private.',
          code: 'PROFILE_PRIVATE',
          player: owner,
          relationship: (await viewerTie(viewerId, userId)).relationship,
        },
        { status: 403 },
      );
    }
    const [{ profile }, tie] = await Promise.all([
      getPlayerProfile(userId),
      viewerTie(viewerId, userId),
    ]);
    if (!profile) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    return NextResponse.json({ profile, ...tie });
  } catch (error) {
    console.error('[users/profile] failed:', error);
    return NextResponse.json({ error: 'Could not load that profile.' }, { status: 500 });
  }
}
