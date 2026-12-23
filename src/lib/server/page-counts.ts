/**
 * lib/server/page-counts.ts
 * ---------------------------------------------------------------------------
 * Counts for the rows a page shows, keyed by row id.
 *
 * Prisma's `_count` inside a list query groups the whole counted table (every
 * bid ever placed, every card owned) before joining it, so a list slows down
 * with the game's age instead of with its own length. These read only the
 * rows asked for, through the index. A row with nothing to count is absent:
 * read it with `?? 0`.
 */

import { prisma } from '@/lib/prisma';

/** Bids placed on each auction. */
export async function bidCounts(auctionIds: string[]): Promise<Map<string, number>> {
  if (auctionIds.length === 0) return new Map();
  const rows = await prisma.bid.groupBy({
    by: ['auctionId'],
    where: { auctionId: { in: auctionIds } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.auctionId, row._count._all]));
}

/** Card copies each player owns. */
export async function ownedCardCounts(userIds: string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.userCard.groupBy({
    by: ['userId'],
    where: { userId: { in: userIds } },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.userId, row._count._all]));
}
