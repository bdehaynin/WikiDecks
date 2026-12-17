/**
 * lib/server/legacy-duels.ts
 * ---------------------------------------------------------------------------
 * The old /duels page (instant duels, tactical duels and group battle rooms)
 * is retired in favour of /battle. Nothing new can be started there, but a
 * player who still has a tactical duel or a room in progress, or a pending
 * challenge or room invite, can open the page to finish it. Everyone else is
 * sent to /battle.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';

/** Message for any request that would start something on the retired page. */
export const LEGACY_DUELS_RETIRED =
  'Duels have moved to Battle. Start a new battle from the Battle page.';

/** 410 Gone response for the routes that used to start a legacy match. */
export function legacyDuelsRetired() {
  return NextResponse.json({ error: LEGACY_DUELS_RETIRED, code: 'DUELS_RETIRED' }, { status: 410 });
}

/** True when the player still has something to finish on the retired page. */
export async function hasRunningLegacyMatch(userId: string): Promise<boolean> {
  const [duels, rooms, invites] = await Promise.all([
    prisma.tacticalDuel.count({
      where: {
        status: { in: ['CHALLENGED', 'ACTIVE'] },
        OR: [{ challengerId: userId }, { opponentId: userId }],
      },
    }),
    prisma.roomMember.count({
      where: { userId, room: { status: { in: ['LOBBY', 'ACTIVE'] } } },
    }),
    prisma.roomInvite.count({
      where: { inviteeId: userId, status: 'PENDING', room: { status: 'LOBBY' } },
    }),
  ]);
  return duels + rooms + invites > 0;
}
