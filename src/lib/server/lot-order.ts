/**
 * lib/server/lot-order.ts
 * ---------------------------------------------------------------------------
 * Which lots one page of a board shows, in order. The database orders the whole
 * board and sends back the ids of that page only: every look at the Auction
 * House used to bring up to 2,000 lots over to be ordered here, and data sent
 * by the database is paid for. The rules are those of `sortAuctions` and
 * `withinPriceRange` in `lib/market.ts`.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import type { AuctionSort, PriceRange } from '@/lib/market';
import type { RarityTier } from '@/lib/scoring';

export interface LotPage {
  /** Only this player's lots, those past their time included. */
  sellerId?: string | null;
  /** The seller's finished sales, the latest first, instead of open lots. */
  pastSales?: boolean;
  rarity?: RarityTier | null;
  /** Only these cards: the answers to a search, best first. */
  cardIds?: readonly string[] | null;
  /** Order by place in `cardIds`. */
  bestFirst?: boolean;
  priceRange: PriceRange;
  sort: AuctionSort;
  offset: number;
  limit: number;
}

/** The standing bid, or the starting price while nobody has bid. */
const PRICE = Prisma.sql`CASE WHEN a."currentBid" > 0 THEN a."currentBid" ELSE a."startingBid" END`;

function orderSql(page: LotPage): Prisma.Sql {
  if (page.pastSales) return Prisma.sql`a."updatedAt" DESC, a.id`;
  if (page.bestFirst && page.cardIds) {
    return Prisma.sql`array_position(${[...page.cardIds]}::text[], a."cardId"), a."expiresAt", a.id`;
  }
  switch (page.sort) {
    case 'recent':
      return Prisma.sql`a."createdAt" DESC, a.id`;
    case 'lowest':
      return Prisma.sql`${PRICE}, a."expiresAt", a.id`;
    case 'highest':
      return Prisma.sql`${PRICE} DESC, a."expiresAt", a.id`;
    case 'ending':
    default:
      return Prisma.sql`a."expiresAt", a.id`;
  }
}

export async function lotPage(page: LotPage): Promise<{ ids: string[]; hasMore: boolean }> {
  const { minPrice, maxPrice } = page.priceRange;
  const where = [
    page.pastSales
      ? Prisma.sql`a.status IN ('SOLD', 'COMPLETED')`
      : Prisma.sql`a.status = 'ACTIVE'`,
    // A lot past its time is waiting to be settled: nobody can bid on it.
    page.sellerId
      ? Prisma.sql`a."sellerId" = ${page.sellerId}`
      : Prisma.sql`a."expiresAt" > ${new Date()}`,
    ...(page.cardIds ? [Prisma.sql`a."cardId" = ANY(${[...page.cardIds]}::text[])`] : []),
    ...(page.rarity
      ? [
          Prisma.sql`EXISTS (
            SELECT 1 FROM cards c WHERE c.id = a."cardId" AND c.rarity = ${page.rarity}::"Rarity"
          )`,
        ]
      : []),
    ...(minPrice === null ? [] : [Prisma.sql`${PRICE} >= ${minPrice}`]),
    ...(maxPrice === null ? [] : [Prisma.sql`${PRICE} <= ${maxPrice}`]),
  ];
  // One more than the page holds says whether another page follows.
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM auctions a
    WHERE ${Prisma.join(where, ' AND ')}
    ORDER BY ${orderSql(page)}
    LIMIT ${page.limit + 1} OFFSET ${page.offset}`;
  return {
    ids: rows.slice(0, page.limit).map((row) => row.id),
    hasMore: rows.length > page.limit,
  };
}
