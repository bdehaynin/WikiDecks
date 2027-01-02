/**
 * lib/server/lot-order.ts
 * ---------------------------------------------------------------------------
 * Which lots one page of a board shows, in order. The database orders the whole
 * board and sends back the ids of that page only: every look at the Auction
 * House used to bring up to 2,000 lots over to be ordered here, and data sent
 * by the database is paid for.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { AUCTION_MIN_RAISE_BPS } from '@/lib/auctions';
import type { AuctionSort, PriceRange } from '@/lib/market';
import type { RarityTier } from '@/lib/scoring';

export interface LotPage {
  /** Only this player's lots, those past their time included. */
  sellerId?: string | null;
  /** The seller's finished sales, the latest first, instead of open lots. */
  pastSales?: boolean;
  /** The seller's lots of the last weeks that nobody bid on and that can be listed again. */
  unsold?: boolean;
  rarity?: RarityTier | null;
  /** Only these cards: the answers to a search, best first. */
  cardIds?: readonly string[] | null;
  /** Order by place in `cardIds`. */
  bestFirst?: boolean;
  priceRange: PriceRange;
  /** Only lots this player can bid on with these coins. */
  within?: { playerId: string; coins: number };
  /** Only other players' lots, of cards on this player's wishlist. */
  wishedBy?: string;
  /** Only other players' lots, of cards this player has no copy of. */
  missingFor?: string;
  /** Only cards that count towards a collection set. */
  inSets?: boolean;
  /** Only the lots of these players. */
  soldBy?: readonly string[];
  sort: AuctionSort;
  offset: number;
  limit: number;
}

/** How long an unsold lot stays offered for another try. */
const UNSOLD_KEPT_MS = 30 * 24 * 60 * 60_000;

/** The standing bid, or the starting price while nobody has bid. */
const PRICE = Prisma.sql`CASE WHEN a."currentBid" > 0 THEN a."currentBid" ELSE a."startingBid" END`;

/** The next bid a lot takes, as `minNextBid` in `lib/auctions` has it. */
const NEXT_BID = Prisma.sql`CASE WHEN a."currentBid" > 0
  THEN GREATEST(a."currentBid" + 1, CEIL(a."currentBid"::numeric * ${10_000 + AUCTION_MIN_RAISE_BPS}::int / 10000))
  ELSE a."startingBid" END`;

function orderSql(page: LotPage): Prisma.Sql {
  if (page.pastSales || page.unsold) return Prisma.sql`a."updatedAt" DESC, a.id`;
  if (page.bestFirst && page.cardIds) {
    return Prisma.sql`array_position(${[...page.cardIds]}::text[], a."cardId"), a."expiresAt", a.id`;
  }
  switch (page.sort) {
    case 'recent':
      return Prisma.sql`a."createdAt" DESC, a.id`;
    case 'lowest':
      return Prisma.sql`${PRICE}, a."expiresAt", a.id`;
    case 'highest':
    case 'budget':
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
      : page.unsold
        ? Prisma.sql`a.status = 'EXPIRED'`
        : Prisma.sql`a.status = 'ACTIVE'`,
    ...(page.unsold
      ? [
          Prisma.sql`a."updatedAt" > ${new Date(Date.now() - UNSOLD_KEPT_MS)}`,
          Prisma.sql`EXISTS (
            SELECT 1 FROM user_cards u
            WHERE u.id = a."userCardId" AND u."userId" = a."sellerId" AND NOT u."isFavorite"
          )`,
          // Its latest lot only, and none once the copy is back at auction.
          Prisma.sql`NOT EXISTS (
            SELECT 1 FROM auctions later
            WHERE later."userCardId" = a."userCardId" AND later."createdAt" > a."createdAt"
          )`,
        ]
      : []),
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
    ...(page.within
      ? [
          Prisma.sql`a."sellerId" <> ${page.within.playerId}`,
          Prisma.sql`${NEXT_BID} <= ${page.within.coins}`,
        ]
      : []),
    ...(page.wishedBy
      ? [
          Prisma.sql`a."sellerId" <> ${page.wishedBy}`,
          Prisma.sql`a."cardId" IN (
            SELECT w."cardId" FROM profile_wishlist w WHERE w."userId" = ${page.wishedBy}
          )`,
        ]
      : []),
    ...(page.missingFor
      ? [
          Prisma.sql`a."sellerId" <> ${page.missingFor}`,
          Prisma.sql`NOT EXISTS (
            SELECT 1 FROM user_cards u
            WHERE u."userId" = ${page.missingFor} AND u."cardId" = a."cardId"
          )`,
        ]
      : []),
    // Not EXISTS: PostgreSQL then looked up every card of every set first (0.9 s on the live site).
    ...(page.inSets
      ? [
          Prisma.sql`(
            SELECT TRUE FROM cards c
            JOIN collection_set_state active ON active.id = 1
            JOIN collection_set_members m
              ON m.snapshot_id = active.active_snapshot_id AND m.wiki_title = c."wikiTitle"
            WHERE c.id = a."cardId" LIMIT 1
          )`,
        ]
      : []),
    ...(page.soldBy ? [Prisma.sql`a."sellerId" = ANY(${[...page.soldBy]}::text[])`] : []),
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
