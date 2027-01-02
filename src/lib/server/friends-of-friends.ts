import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { toAvatarCardView, type AvatarCardView } from '@/lib/avatar';
import { prisma } from '@/lib/prisma';
import { friendUserSelect } from './social';

/** A few faces to recognise, not a directory. */
const SHOWN = 5;

export interface KnownPlayerView {
  userId: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  /** Friends in common, by name. */
  through: string[];
}

/**
 * Players who are friends with the player's friends, those with the most friends in common first.
 * Five friends who join through one link each know only the one who sent it: this brings the
 * others together.
 *
 * Who is friends with whom is only told when both of them have a public profile. Anyone the
 * player already has a tie with, a refused request or a block included, is left out.
 */
export async function friendsOfFriends(
  userId: string,
  friendIds: string[],
): Promise<KnownPlayerView[]> {
  if (friendIds.length === 0) return [];
  const found = await prisma.$queryRaw<{ id: string; through: string[] }[]>(Prisma.sql`
    WITH ties AS (
      SELECT f."requesterId" AS via, f."addresseeId" AS other FROM friendships f
      WHERE f.status = 'ACCEPTED' AND f."requesterId" = ANY(${friendIds})
      UNION
      SELECT f."addresseeId", f."requesterId" FROM friendships f
      WHERE f.status = 'ACCEPTED' AND f."addresseeId" = ANY(${friendIds})
    )
    SELECT u.id, ARRAY_AGG(v.username ORDER BY v.username) AS through
    FROM ties
    JOIN users v ON v.id = ties.via AND v."profilePublic" AND NOT v."isBot" AND NOT v."isHouse"
    JOIN users u ON u.id = ties.other AND u."profilePublic" AND NOT u."isBot" AND NOT u."isHouse"
      AND (u."suspendedAt" IS NULL OR u."suspendedUntil" <= NOW())
    WHERE u.id <> ${userId}
      AND NOT EXISTS (
        SELECT 1 FROM friendships mine
        WHERE mine."requesterId" = ${userId} AND mine."addresseeId" = u.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM friendships mine
        WHERE mine."addresseeId" = ${userId} AND mine."requesterId" = u.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM user_blocks b
        WHERE (b."blockerId" = ${userId} AND b."blockedId" = u.id)
          OR (b."blockerId" = u.id AND b."blockedId" = ${userId})
      )
    GROUP BY u.id
    ORDER BY COUNT(*) DESC, MAX(u."lastSeenAt") DESC NULLS LAST, u.id
    LIMIT ${SHOWN}`);
  if (found.length === 0) return [];
  const players = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: found.map((row) => row.id) } },
        select: friendUserSelect,
      })
    ).map((player) => [player.id, player]),
  );
  return found.flatMap(({ id, through }) => {
    const player = players.get(id);
    if (!player) return [];
    return {
      userId: id,
      username: player.username,
      avatar: player.avatar,
      avatarCard: toAvatarCardView(player),
      through,
    };
  });
}
