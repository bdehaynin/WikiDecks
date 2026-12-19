/**
 * lib/server/wishlist-links.ts
 * ---------------------------------------------------------------------------
 * A set's "add missing cards" stores wishlist rows by Wikipedia title, so a
 * wish for an article that is not a playable card yet has a null `cardId`.
 * The catalog's Wishlist filter and auction alerts both look wishes up by
 * `cardId`, so those rows stayed invisible to them even after the article
 * became a card. Linking a row to its card once the card exists fixes both
 * without a second lookup path.
 */

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * Point title-only wishlist rows at their card when one now exists. Safe to
 * run any number of times. Scoped to one player (catalog filter) or one
 * article (auction alerts). Skips a row whose card the player already wants
 * through another row, so the unique (player, card) pair always holds.
 */
export async function linkWishlistCards(
  scope: { userId: string } | { wikiTitle: string },
): Promise<number> {
  const filter =
    'userId' in scope
      ? Prisma.sql`w."userId" = ${scope.userId}`
      : Prisma.sql`w."wikiTitle" = ${scope.wikiTitle}`;
  return prisma.$executeRaw`
    UPDATE profile_wishlist w
    SET "cardId" = c.id
    FROM cards c
    WHERE w."cardId" IS NULL
      AND c."wikiTitle" = w."wikiTitle"
      AND ${filter}
      AND NOT EXISTS (
        SELECT 1 FROM profile_wishlist d WHERE d."userId" = w."userId" AND d."cardId" = c.id
      )
  `;
}

/** Wishes for articles that are not playable cards yet (run after linking). */
export function countUnplayableWishes(userId: string): Promise<number> {
  return prisma.profileWishlist.count({ where: { userId, cardId: null } });
}
