import 'server-only';

import { prisma } from '@/lib/prisma';

/** Copies in a player's collection of cards on an accepted friend's wishlist. */
export async function friendsWantCount(userId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS count FROM user_cards uc
    WHERE uc."userId" = ${userId} AND uc."cardId" IN (
      SELECT w."cardId" FROM friendships f
      JOIN profile_wishlist w ON w."userId" =
        CASE WHEN f."requesterId" = ${userId} THEN f."addresseeId" ELSE f."requesterId" END
      WHERE f.status = 'ACCEPTED' AND (f."requesterId" = ${userId} OR f."addresseeId" = ${userId})
    )`;
  return rows[0]?.count ?? 0;
}
