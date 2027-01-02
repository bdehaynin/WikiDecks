import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

import { friendIds } from './friends-feed';

/**
 * The player's cards that an accepted friend wishes for, with the copies of each. A wish stays
 * listed once its card is in hand, so the friends who have the card by now do not count.
 *
 * The friends are read first and given by id: joined here, PostgreSQL compared every wish on the
 * site with every friend (3 s for 300 friends).
 */
function wantedCards(userId: string, friends: string[]) {
  return prisma.$queryRaw<{ cardId: string; copies: number }[]>(Prisma.sql`
    WITH mine AS MATERIALIZED (
      SELECT "cardId", COUNT(*)::int AS copies FROM user_cards
      WHERE "userId" = ${userId} GROUP BY "cardId"
    ),
    wishes AS MATERIALIZED (
      SELECT w."userId", w."cardId" FROM profile_wishlist w
      WHERE w."userId" = ANY(${friends}) AND w."cardId" IN (SELECT mine."cardId" FROM mine)
    )
    SELECT mine."cardId", mine.copies FROM mine
    WHERE mine."cardId" IN (
      SELECT wishes."cardId" FROM wishes
      WHERE NOT EXISTS (
        SELECT 1 FROM user_cards theirs
        WHERE theirs."userId" = wishes."userId" AND theirs."cardId" = wishes."cardId"
      )
    )`);
}

async function wanted(userId: string) {
  const friends = await friendIds(userId);
  return friends.length === 0 ? [] : wantedCards(userId, friends);
}

/** How many copies friends want. */
export async function friendsWantCount(userId: string): Promise<number> {
  return (await wanted(userId)).reduce((sum, row) => sum + row.copies, 0);
}

/** The cards friends want, once each. */
export async function cardsFriendsWant(userId: string): Promise<string[]> {
  return (await wanted(userId)).map((row) => row.cardId);
}

/** The friends who wish for each of these cards, those seen last on the site first. */
export async function friendsWishing(
  userId: string,
  cardIds: string[],
): Promise<Map<string, string[]>> {
  const friends = await friendIds(userId);
  const names = new Map<string, string[]>();
  if (friends.length === 0) return names;
  const wishes = await prisma.profileWishlist.findMany({
    where: { userId: { in: friends }, cardId: { in: cardIds } },
    select: { cardId: true, user: { select: { username: true } } },
    orderBy: { user: { lastSeenAt: { sort: 'desc', nulls: 'last' } } },
  });
  for (const { cardId, user } of wishes) {
    if (cardId && user) names.set(cardId, [...(names.get(cardId) ?? []), user.username]);
  }
  return names;
}

/** Which of these cards are on this player's wishlist. */
export async function wishedAmong(userId: string, cardIds: string[]): Promise<string[]> {
  if (cardIds.length === 0) return [];
  const wishes = await prisma.profileWishlist.findMany({
    where: { userId, cardId: { in: [...new Set(cardIds)] } },
    select: { cardId: true },
  });
  return wishes.flatMap(({ cardId }) => cardId ?? []);
}
