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
import { relationshipWith } from '@/lib/social';
import { blockBetween } from '@/lib/server/blocks';
import { contactAllowed } from '@/lib/server/social';

/** The signed-in viewer's tie to this player, for the profile's action buttons. */
async function viewerRelationship(viewerId: string | null, userId: string) {
  if (!viewerId || viewerId === userId) return null;
  if ((await blockBetween(viewerId, userId)) === 'mine') return 'blocked';
  const rows = await prisma.friendship.findMany({
    where: {
      OR: [
        { requesterId: viewerId, addresseeId: userId },
        { requesterId: userId, addresseeId: viewerId },
      ],
    },
  });
  const { kind } = relationshipWith(viewerId, userId, rows);
  // A rejected request can be sent again, so it reads as no tie at all.
  return kind === 'rejected' ? 'none' : kind;
}

/** Whether the viewer may message or challenge this player (privacy settings). */
async function viewerContact(viewerId: string | null, userId: string) {
  if (!viewerId || viewerId === userId) return null;
  const [message, challenge] = await Promise.all([
    contactAllowed(viewerId, userId, 'message'),
    contactAllowed(viewerId, userId, 'challenge'),
  ]);
  return { message: message.ok, challenge: challenge.ok };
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
          error: 'This profile is visible to friends only.',
          code: 'PROFILE_PRIVATE',
          player: owner,
          relationship: await viewerRelationship(viewerId, userId),
        },
        { status: 403 },
      );
    }
    const { profile } = await getPlayerProfile(userId);
    if (!profile) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    return NextResponse.json({
      profile,
      relationship: await viewerRelationship(viewerId, userId),
      contact: await viewerContact(viewerId, userId),
    });
  } catch (error) {
    console.error('[users/profile] failed:', error);
    return NextResponse.json({ error: 'Could not load that profile.' }, { status: 500 });
  }
}
