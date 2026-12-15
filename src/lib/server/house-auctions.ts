/**
 * lib/server/house-auctions.ts
 * ---------------------------------------------------------------------------
 * Quill the Merchant's daily lots: a few cards listed once per UTC day by the
 * game-run merchant account, at opening prices from the fixed rarity table in
 * `lib/house.ts`. Runs right after the daily settlement tick.
 *
 * Quill never bids. Each lot is a fresh copy minted for the listing; a lot
 * nobody bids on is removed at settlement (see `settleOneAuction`), so the
 * merchant never builds up a collection.
 */

import 'server-only';

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import {
  HOUSE_MERCHANT_ID,
  houseLotExpiry,
  houseLotRarities,
  houseOpeningPrice,
  utcDayStart,
} from '@/lib/house';
import type { RarityTier } from '@/lib/scoring';

import { notifyWishlisters } from './auctions';

export interface HouseLotsResult {
  listed: Array<{ auctionId: string; cardId: string; rarity: RarityTier; startingBid: number }>;
  skipped: 'already_listed_today' | 'no_merchant' | null;
}

/**
 * Prefer a card some player has wishlisted (half the time, when one exists
 * at that rarity) so lots meet real demand; otherwise any eligible card.
 * Sensitive articles and cards without artwork are never listed.
 */
async function pickCard(
  tx: Prisma.TransactionClient,
  rarity: RarityTier,
  exclude: string[],
): Promise<string | null> {
  const excluded = exclude.length > 0 ? exclude : [''];
  if (Math.random() < 0.5) {
    const wished = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT DISTINCT c.id FROM profile_wishlist w JOIN cards c ON c.id = w."cardId"
      WHERE c.rarity = ${rarity}::"Rarity" AND NOT c."isSensitive"
        AND (c."imageUrl" IS NOT NULL OR c."customImageUrl" IS NOT NULL)
        AND c.id <> ALL(${excluded}::text[])
      LIMIT 200
    `);
    if (wished.length > 0) return wished[Math.floor(Math.random() * wished.length)]!.id;
  }
  // A page sample keeps the daily pick cheap on the large tiers; the full
  // scan is only the fallback for a sample that happens to miss.
  for (const sample of [Prisma.sql`TABLESAMPLE SYSTEM (2)`, Prisma.empty]) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT c.id FROM cards c ${sample}
      WHERE c.rarity = ${rarity}::"Rarity" AND NOT c."isSensitive"
        AND (c."imageUrl" IS NOT NULL OR c."customImageUrl" IS NOT NULL)
        AND c.id <> ALL(${excluded}::text[])
      ORDER BY random() LIMIT 1
    `);
    if (rows[0]) return rows[0].id;
  }
  return null;
}

/**
 * List today's lots once. Idempotent per UTC day: a retried or doubled tick
 * finds today's lots (under a transaction-scoped advisory lock) and lists
 * nothing more.
 */
export async function listDailyHouseLots(now: Date = new Date()): Promise<HouseLotsResult> {
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('house-lots', 0))`;
      const merchant = await tx.user.findFirst({
        where: { id: HOUSE_MERCHANT_ID, isHouse: true },
        select: { id: true },
      });
      if (!merchant) return { listed: [], skipped: 'no_merchant' as const };

      const today = await tx.auction.count({
        where: { sellerId: merchant.id, createdAt: { gte: utcDayStart(now) } },
      });
      if (today > 0) return { listed: [], skipped: 'already_listed_today' as const };

      const expiresAt = houseLotExpiry(now);
      const listed: HouseLotsResult['listed'] = [];
      for (const rarity of houseLotRarities(now)) {
        const startingBid = houseOpeningPrice(rarity);
        if (startingBid === null) continue;
        const cardId = await pickCard(
          tx,
          rarity,
          listed.map((lot) => lot.cardId),
        );
        if (!cardId) continue;
        const copy = await tx.userCard.create({
          data: { userId: merchant.id, cardId, inAuction: true },
          select: { id: true },
        });
        const auction = await tx.auction.create({
          data: {
            userCardId: copy.id,
            sellerId: merchant.id,
            startingBid,
            buyoutPrice: null,
            currentBid: 0,
            expiresAt,
          },
          select: { id: true },
        });
        listed.push({ auctionId: auction.id, cardId, rarity, startingBid });
      }
      return { listed, skipped: null };
    },
    { timeout: 60_000 },
  );

  // Players who wishlisted a listed card hear about it, like any listing.
  for (const lot of result.listed) {
    await notifyWishlisters(lot.auctionId).catch((error: unknown) => {
      console.warn('[house-lots] wishlist alerts failed', lot.auctionId, error);
    });
  }
  return result;
}
