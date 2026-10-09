/**
 * lib/server/social.ts
 * ---------------------------------------------------------------------------
 * Shared friendship lookups for the social routes.
 *
 * One row per ordered pair at most (the reverse pair is auto-accepted
 * application-side instead of stored), so "both directions" is at most two
 * rows and every check below is a single indexed query.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import type { AvatarCardView } from '@/lib/avatar';
import { avatarCardSelect, toAvatarCardView } from '../avatar';

/** Every friendship row mentioning both players, either direction. */
export async function relationshipRows(selfId: string, otherId: string) {
  return prisma.friendship.findMany({
    where: {
      OR: [
        { requesterId: selfId, addresseeId: otherId },
        { requesterId: otherId, addresseeId: selfId },
      ],
    },
  });
}

/** True when an ACCEPTED row links the two players in either direction. */
export async function areFriends(selfId: string, otherId: string): Promise<boolean> {
  if (selfId === otherId) return false;
  const row = await prisma.friendship.findFirst({
    where: {
      status: 'ACCEPTED',
      OR: [
        { requesterId: selfId, addresseeId: otherId },
        { requesterId: otherId, addresseeId: selfId },
      ],
    },
    select: { id: true },
  });
  return row !== null;
}

export interface FriendView {
  friendshipId: string;
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  lastSeenAt: string | null;
  online: boolean;
}

const ONLINE_WINDOW_MS = 10 * 60 * 1000;

/** The user columns every friendship payload carries (legacy + card photo). */
export const friendUserSelect = {
  id: true,
  username: true,
  avatar: true,
  avatarCardId: true,
  avatarFocalX: true,
  avatarFocalY: true,
  avatarCard: { select: avatarCardSelect },
  lastSeenAt: true,
} as const;

/** Everyone sharing an ACCEPTED row with `userId`, most recent first. */
export async function friendsOf(userId: string): Promise<FriendView[]> {
  const rows = await prisma.friendship.findMany({
    where: {
      status: 'ACCEPTED',
      OR: [{ requesterId: userId }, { addresseeId: userId }],
    },
    include: {
      requester: { select: friendUserSelect },
      addressee: { select: friendUserSelect },
    },
    orderBy: { updatedAt: 'desc' },
  });

  const now = Date.now();
  return rows.map((row) => {
    const other = row.requesterId === userId ? row.addressee : row.requester;
    const seenAt = other.lastSeenAt?.getTime() ?? 0;
    return {
      friendshipId: row.id,
      userId: other.id,
      username: other.username,
      avatar: other.avatar,
      avatarCard: toAvatarCardView(other),
      lastSeenAt: other.lastSeenAt?.toISOString() ?? null,
      online: now - seenAt < ONLINE_WINDOW_MS,
    };
  });
}
