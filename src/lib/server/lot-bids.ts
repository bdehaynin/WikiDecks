/**
 * lib/server/lot-bids.ts
 * ---------------------------------------------------------------------------
 * The bids on one lot, newest first, as the bid history shows them.
 */

import { Prisma } from '@/generated/prisma/client';
import { avatarCardSelect, toAvatarCardView, type AvatarCardView } from '@/lib/avatar';
import { prisma } from '@/lib/prisma';
import { withRelated } from '@/lib/server/with-related';

export interface LotBid {
  id: string;
  amount: number;
  bidder: string;
  bidderId: string;
  avatarCard: AvatarCardView | null;
  /** ISO time. */
  createdAt: string;
}

const BIDDER_SELECT = {
  id: true,
  username: true,
  avatarCardId: true,
  avatarFocalX: true,
  avatarFocalY: true,
  avatarFrame: true,
  avatarCard: { select: avatarCardSelect },
} as const;

/** Every bid on the lot. */
export async function lotBids(auctionId: string): Promise<LotBid[]> {
  const bids = await prisma.bid.findMany({
    where: { auctionId },
    select: { id: true, amount: true, createdAt: true, bidder: { select: BIDDER_SELECT } },
    orderBy: { createdAt: 'desc' },
  });
  return withRelated(bids, 'bidder').map((bid) => ({
    id: bid.id,
    amount: bid.amount,
    bidder: bid.bidder.username,
    bidderId: bid.bidder.id,
    avatarCard: toAvatarCardView(bid.bidder),
    createdAt: bid.createdAt.toISOString(),
  }));
}

type Bidder = Pick<LotBid, 'bidder' | 'avatarCard'>;

/** Names and pictures of players bidding now: the same few come back with every bid. */
const bidders = new Map<string, Bidder>();
const BIDDERS_KEPT_MS = 60_000;
let biddersSince = 0;

/** The `count` newest bids on each lot, in one small query however many lots moved. */
export async function newestBids(lotIds: string[], count: number): Promise<Map<string, LotBid[]>> {
  const found = new Map<string, LotBid[]>(lotIds.map((id) => [id, []]));
  if (lotIds.length === 0) return found;
  const rows = await prisma.$queryRaw<
    { id: string; auctionId: string; bidderId: string; amount: number; createdAt: Date }[]
  >(Prisma.sql`
    SELECT b.id, b."auctionId", b."bidderId", b.amount, b."createdAt"
    FROM unnest(${lotIds}::text[]) AS lot(id)
    CROSS JOIN LATERAL (
      SELECT * FROM bids WHERE "auctionId" = lot.id ORDER BY "createdAt" DESC LIMIT ${count}
    ) b
    ORDER BY b."createdAt" DESC`);
  if (Date.now() - biddersSince > BIDDERS_KEPT_MS) {
    bidders.clear();
    biddersSince = Date.now();
  }
  const unknown = [...new Set(rows.map((row) => row.bidderId))].filter((id) => !bidders.has(id));
  if (unknown.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: unknown } },
      select: BIDDER_SELECT,
    });
    for (const user of users)
      bidders.set(user.id, { bidder: user.username, avatarCard: toAvatarCardView(user) });
  }
  for (const { auctionId, createdAt, ...bid } of rows) {
    const who = bidders.get(bid.bidderId);
    if (who) found.get(auctionId)?.push({ ...bid, ...who, createdAt: createdAt.toISOString() });
  }
  return found;
}
