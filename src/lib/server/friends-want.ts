import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * A player's copies of cards on an accepted friend's wishlist. A wish stays listed once its card is
 * in hand, so the friends who have the card by now do not count.
 */
const wantedCopies = (userId: string) => Prisma.sql`
  FROM user_cards uc
  WHERE uc."userId" = ${userId} AND uc."cardId" IN (
    SELECT w."cardId" FROM friendships f
    JOIN profile_wishlist w ON w."userId" =
      CASE WHEN f."requesterId" = ${userId} THEN f."addresseeId" ELSE f."requesterId" END
    WHERE f.status = 'ACCEPTED' AND (f."requesterId" = ${userId} OR f."addresseeId" = ${userId})
      AND NOT EXISTS (
        SELECT 1 FROM user_cards theirs
        WHERE theirs."userId" = w."userId" AND theirs."cardId" = w."cardId"
      )
  )`;

/** How many copies friends want. */
export async function friendsWantCount(userId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS count ${wantedCopies(userId)}`;
  return rows[0]?.count ?? 0;
}

/** The cards friends want, once each. */
export async function cardsFriendsWant(userId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ cardId: string }[]>`
    SELECT DISTINCT uc."cardId" ${wantedCopies(userId)}`;
  return rows.map((row) => row.cardId);
}
