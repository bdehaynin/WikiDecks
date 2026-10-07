/**
 * lib/server/auctions.ts
 * ---------------------------------------------------------------------------
 * Database transactions behind the auction-house routes.
 *
 * Every function here owns exactly one Prisma transaction: the balance check
 * and the coin movement are the *same* statement wherever coins move (the
 * `UPDATE ... WHERE coins >= amount` pattern from the pack purchase route),
 * so concurrent bidders cannot both spend the same coins and concurrent
 * listings cannot overshoot the tier cap beyond the race window.
 */

import { prisma } from '@/lib/prisma';
import { limitsForUser, TIER_LIMITS } from '@/lib/pro';

import {
  escrowMovement,
  isAuctionExpired,
  minNextBid,
  settleOutcome,
  type ListingInput,
} from '../auctions';

// ---------------------------------------------------------------------------
// Create listing
// ---------------------------------------------------------------------------

export type CreateListingResult =
  | {
      kind: 'ok';
      auction: { id: string; startingBid: number; expiresAt: Date; status: string };
      cap: number;
    }
  | { kind: 'not_found' }
  | { kind: 'not_owned' }
  | { kind: 'already_listed' }
  | { kind: 'capped'; cap: number; activeCount: number };

export async function createListing(
  sellerId: string,
  input: ListingInput,
): Promise<CreateListingResult> {
  return prisma.$transaction(async (tx) => {
    const copy = await tx.userCard.findUnique({
      where: { id: input.userCardId },
      select: { id: true, userId: true },
    });
    if (!copy) return { kind: 'not_found' } as const;
    if (copy.userId !== sellerId) return { kind: 'not_owned' } as const;

    const live = await tx.auction.findFirst({
      where: { userCardId: input.userCardId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (live) return { kind: 'already_listed' } as const;

    const seller = await tx.user.findUnique({
      where: { id: sellerId },
      select: { subscriptionTier: true, subscriptionExpiresAt: true },
    });
    if (!seller) return { kind: 'not_found' } as const;

    const cap = limitsForUser(seller).maxActiveAuctions;
    const activeCount = await tx.auction.count({
      where: { sellerId, status: 'ACTIVE' },
    });
    if (activeCount >= cap) return { kind: 'capped', cap, activeCount } as const;

    const auction = await tx.auction.create({
      data: {
        userCardId: input.userCardId,
        sellerId,
        startingBid: input.startingBid,
        currentBid: 0,
        expiresAt: new Date(Date.now() + input.durationHours * 3_600_000),
      },
      select: { id: true, startingBid: true, expiresAt: true, status: true },
    });
    return { kind: 'ok', auction, cap } as const;
  });
}

// ---------------------------------------------------------------------------
// Place bid (escrow)
// ---------------------------------------------------------------------------

export type PlaceBidResult =
  | {
      kind: 'ok';
      auctionId: string;
      amount: number;
      coinsRemaining: number;
      outbidBidderId: string | null;
    }
  | { kind: 'not_found' }
  | { kind: 'not_active' }
  | { kind: 'ended' }
  | { kind: 'own_auction' }
  | { kind: 'already_owned' }
  | { kind: 'too_low'; minimum: number }
  | { kind: 'insufficient'; minimum: number };

export async function placeBid(
  auctionId: string,
  bidderId: string,
  amount: number,
): Promise<PlaceBidResult> {
  return prisma.$transaction(async (tx) => {
    const auction = await tx.auction.findUnique({
      where: { id: auctionId },
      select: {
        id: true,
        status: true,
        sellerId: true,
        startingBid: true,
        currentBid: true,
        highestBidderId: true,
        expiresAt: true,
        userCard: { select: { cardId: true } },
      },
    });
    if (!auction) return { kind: 'not_found' } as const;
    if (auction.status !== 'ACTIVE') return { kind: 'not_active' } as const;
    if (isAuctionExpired(auction.expiresAt)) return { kind: 'ended' } as const;
    if (auction.sellerId === bidderId) return { kind: 'own_auction' } as const;

    const minimum = minNextBid(auction);
    if (!Number.isInteger(amount) || amount < minimum) {
      return { kind: 'too_low', minimum } as const;
    }

    /*
     * No pointless purchases: a bidder who already owns the card (as their
     * own copy — `UserCard` is unique per player) cannot bid on another copy.
     * Besides saving the bidder from themselves, this keeps settlement total:
     * transferring the copy can never collide with the winner's collection.
     */
    const alreadyOwned = await tx.userCard.findUnique({
      where: { userId_cardId: { userId: bidderId, cardId: auction.userCard.cardId } },
      select: { id: true },
    });
    if (alreadyOwned) return { kind: 'already_owned' } as const;

    /*
     * A bidder raising their own standing bid only owes the difference — the
     * rest is already escrowed. Everyone else pays the full amount up front,
     * and the previous holder is refunded in this same transaction.
     */
    const movement = escrowMovement({
      auction,
      highestBidderId: auction.highestBidderId,
      bidderId,
      amount,
    });

    const debited = await tx.user.updateMany({
      where: { id: bidderId, coins: { gte: movement.debitBidder } },
      data: { coins: { decrement: movement.debitBidder } },
    });
    if (debited.count === 0) return { kind: 'insufficient', minimum } as const;

    if (movement.refundBidderId !== null && movement.refundAmount > 0) {
      await tx.user.update({
        where: { id: movement.refundBidderId },
        data: { coins: { increment: movement.refundAmount } },
      });
    }

    await tx.bid.create({
      data: { auctionId, bidderId, amount },
    });
    await tx.auction.update({
      where: { id: auctionId },
      data: { currentBid: amount, highestBidderId: bidderId },
    });

    const after = await tx.user.findUnique({
      where: { id: bidderId },
      select: { coins: true },
    });

    return {
      kind: 'ok',
      auctionId,
      amount,
      coinsRemaining: after?.coins ?? 0,
      outbidBidderId: movement.refundBidderId,
    } as const;
  });
}

// ---------------------------------------------------------------------------
// Settle expired auctions
// ---------------------------------------------------------------------------

export interface SettledAuction {
  auctionId: string;
  outcome: 'sold' | 'expired';
  price: number | null;
  winnerId: string | null;
}

export async function settleDueAuctions(
  now: Date = new Date(),
  onlyId?: string,
): Promise<{
  settled: SettledAuction[];
}> {
  const due = await prisma.auction.findMany({
    where: {
      ...(onlyId ? { id: onlyId } : {}),
      status: 'ACTIVE',
      expiresAt: { lte: now },
    },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: 100,
  });

  const settled: SettledAuction[] = [];
  for (const { id } of due) {
    const result = await settleOneAuction(id, now);
    if (result) settled.push(result);
  }
  return { settled };
}

/**
 * Settle a single auction. Returns null when another worker got there first
 * (status left ACTIVE), which makes settlement safe to retry and to run from
 * a cron tick as well as from the marketplace page load.
 */
async function settleOneAuction(auctionId: string, now: Date): Promise<SettledAuction | null> {
  return prisma.$transaction(async (tx) => {
    const auction = await tx.auction.findUnique({
      where: { id: auctionId },
      select: {
        id: true,
        status: true,
        sellerId: true,
        currentBid: true,
        highestBidderId: true,
        expiresAt: true,
        userCardId: true,
        userCard: { select: { cardId: true } },
      },
    });
    if (!auction) return null;

    const outcome = settleOutcome({
      auction,
      highestBid:
        auction.highestBidderId !== null
          ? { bidderId: auction.highestBidderId, amount: auction.currentBid }
          : null,
      now: now.getTime(),
    });

    if (outcome.kind === 'not_active' || outcome.kind === 'not_due') return null;

    if (outcome.kind === 'expired_no_bids') {
      await tx.auction.update({
        where: { id: auctionId },
        data: { status: 'EXPIRED' },
      });
      return { auctionId, outcome: 'expired', price: null, winnerId: null };
    }

    /*
     * Defensive: bid-time rules forbid bidding on a card you already own, so
     * the transfer below cannot collide with the winner's collection. If the
     * data ever disagrees anyway, refund rather than violate the constraint.
     */
    const clash = await tx.userCard.findUnique({
      where: { userId_cardId: { userId: outcome.winnerId, cardId: auction.userCard.cardId } },
      select: { id: true },
    });
    if (clash) {
      await tx.user.update({
        where: { id: outcome.winnerId },
        data: { coins: { increment: outcome.price } },
      });
      await tx.auction.update({
        where: { id: auctionId },
        data: { status: 'EXPIRED' },
      });
      return { auctionId, outcome: 'expired', price: null, winnerId: null };
    }

    // Ownership moves to the winner; the winner's escrow already left their
    // balance when they bid, so only the seller is credited here.
    await tx.userCard.update({
      where: { id: auction.userCardId },
      data: { userId: outcome.winnerId },
    });
    await tx.user.update({
      where: { id: auction.sellerId },
      data: { coins: { increment: outcome.price } },
    });
    await tx.auction.update({
      where: { id: auctionId },
      data: { status: 'COMPLETED' },
    });
    await tx.marketSale.create({
      data: { cardId: auction.userCard.cardId, price: outcome.price, soldAt: now },
    });

    return { auctionId, outcome: 'sold', price: outcome.price, winnerId: outcome.winnerId };
  });
}

// ---------------------------------------------------------------------------
// Cancel listing
// ---------------------------------------------------------------------------

export type CancelListingResult =
  | { kind: 'ok'; auctionId: string }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'not_active' }
  | { kind: 'has_bids' };

export async function cancelListing(
  auctionId: string,
  sellerId: string,
): Promise<CancelListingResult> {
  const auction = await prisma.auction.findUnique({
    where: { id: auctionId },
    select: { id: true, sellerId: true, status: true, currentBid: true },
  });
  if (!auction) return { kind: 'not_found' };
  if (auction.sellerId !== sellerId) return { kind: 'forbidden' };
  if (auction.status !== 'ACTIVE') return { kind: 'not_active' };
  // Cancelling a bid-on auction would strand escrow; the seller's way out is
  // to let the clock run and collect the sale.
  if (auction.currentBid > 0) return { kind: 'has_bids' };

  await prisma.auction.update({
    where: { id: auctionId },
    data: { status: 'CANCELLED' },
  });
  return { kind: 'ok', auctionId };
}

export { TIER_LIMITS };
