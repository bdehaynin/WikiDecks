/**
 * lib/server/lot-standing.ts
 * ---------------------------------------------------------------------------
 * Where one lot stands right now, for one viewer: price, leader, clock.
 *
 * Every answer to a bid carries it, so the lot page shows the new price
 * without asking again, and open lot pages read it every few seconds while
 * players are bidding. One indexed query, unlike the full listing.
 */

import { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { lookNow } from '@/lib/server/lot-watch';

export interface LotStanding {
  id: string;
  status: string;
  currentBid: number;
  highestBidderId: string | null;
  highestBidder: { id: string; username: string } | null;
  /** ISO time. */
  expiresAt: string;
  bidsCount: number;
  isHighestBidder: boolean;
  hasBid: boolean;
  /** The viewer's own automatic bid limit; a rival's is never sent. */
  myMaxBid: number | null;
}

interface StandingRow {
  status: string;
  currentBid: number;
  highestBidderId: string | null;
  leaderName: string | null;
  expiresAt: Date;
  bidsCount: number;
  hasBid: boolean;
  myMaxBid: number | null;
}

export async function lotStanding(
  auctionId: string,
  viewerId: string,
): Promise<LotStanding | null> {
  const [row] = await prisma.$queryRaw<StandingRow[]>(Prisma.sql`
    SELECT a.status::text AS status, a."currentBid", a."highestBidderId", a."expiresAt",
           u.username AS "leaderName",
           (SELECT count(*)::int FROM bids b WHERE b."auctionId" = a.id) AS "bidsCount",
           EXISTS (SELECT 1 FROM bids b WHERE b."auctionId" = a.id AND b."bidderId" = ${viewerId})
             AS "hasBid",
           CASE WHEN a."proxyBidderId" = ${viewerId} THEN a."proxyCeiling" END AS "myMaxBid"
    FROM auctions a LEFT JOIN users u ON u.id = a."highestBidderId"
    WHERE a.id = ${auctionId}
  `);
  if (!row) return null;
  return {
    id: auctionId,
    status: row.status,
    currentBid: row.currentBid,
    highestBidderId: row.highestBidderId,
    highestBidder:
      row.highestBidderId !== null && row.leaderName !== null
        ? { id: row.highestBidderId, username: row.leaderName }
        : null,
    expiresAt: row.expiresAt.toISOString(),
    bidsCount: row.bidsCount,
    isHighestBidder: row.highestBidderId === viewerId,
    hasBid: row.hasBid,
    myMaxBid: row.myMaxBid,
  };
}

/** For a bid's answer: the bid is already decided, so a failed read must not turn it into an error. */
export async function lotAfterBid(
  auctionId: string,
  viewerId: string,
): Promise<{ lot?: LotStanding }> {
  // The open pages this server feeds hear of the bid now, not at their next look.
  lookNow();
  try {
    const lot = await lotStanding(auctionId, viewerId);
    return lot ? { lot } : {};
  } catch (error) {
    console.error('[lot-standing] failed after a bid:', error);
    return {};
  }
}
