/**
 * lib/auctions.ts
 * ---------------------------------------------------------------------------
 * Auction-house rules: minimum bids, bid validation, escrow balance math and
 * settlement outcomes.
 *
 * Pure module — no I/O, no database — so the money-movement rules are
 * unit-testable without a database. The routes in `src/app/api/auctions/*`
 * enforce these rules inside Prisma transactions; this file only computes the
 * answers from stored state.
 *
 * ## Escrow model
 *
 * A bid *moves* coins, it does not promise them. Placing a bid deducts the
 * full bid amount from the bidder immediately; outbidding someone refunds
 * their escrowed amount in the same transaction. Settlement therefore only
 * credits the seller — the winner's coins left their balance when they bid,
 * and every loser has already been refunded.
 */

export const AUCTION_MIN_BID = 1;

/** Minimum raise over the standing bid. Kept at 1 coin: simple, legible. */
export const AUCTION_MIN_INCREMENT = 1;

/** Default listing duration when the client omits it. */
export const AUCTION_DEFAULT_DURATION_HOURS = 72;

/** Upper bound on listing duration (one week). */
export const AUCTION_MAX_DURATION_HOURS = 168;

/** Minimum state needed to price or validate a bid on an auction. */
export interface AuctionLike {
  status: string;
  startingBid: number;
  currentBid: number;
  sellerId: string;
  expiresAt: Date | string;
}

/** True when the listing clock has run out (regardless of status). */
export function isAuctionExpired(expiresAt: Date | string, now: number = Date.now()): boolean {
  const stamp = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  if (Number.isNaN(stamp)) return true;
  return stamp <= now;
}

/**
 * Lowest acceptable amount for the next bid.
 *
 * The opening bid must meet the seller's reserve; every later bid must beat
 * the standing bid by at least `AUCTION_MIN_INCREMENT`.
 */
export function minNextBid(auction: Pick<AuctionLike, 'startingBid' | 'currentBid'>): number {
  if (auction.currentBid > 0) return auction.currentBid + AUCTION_MIN_INCREMENT;
  return Math.max(AUCTION_MIN_BID, Math.floor(auction.startingBid));
}

export type BidRejection =
  'NOT_ACTIVE' | 'ENDED' | 'OWN_AUCTION' | 'TOO_LOW' | 'INSUFFICIENT_FUNDS';

export type BidValidation =
  { ok: true; amount: number } | { ok: false; reason: BidRejection; minimum?: number };

/**
 * Decide whether a bid may be placed, before any coins move.
 *
 * Order matters: lifecycle checks first (so an ended auction reports
 * `ENDED` rather than `TOO_LOW`), then ownership, then price, then funds —
 * each mapping to a distinct HTTP status in the route.
 */
export function validateBid(input: {
  auction: AuctionLike;
  bidderId: string;
  /** Current coin balance of the bidder (before escrow). */
  bidderCoins: number;
  amount: number;
  now?: number;
}): BidValidation {
  const { auction, bidderId, bidderCoins, amount } = input;
  const now = input.now ?? Date.now();

  if (auction.status !== 'ACTIVE') {
    return { ok: false, reason: 'NOT_ACTIVE' };
  }
  if (isAuctionExpired(auction.expiresAt, now)) {
    return { ok: false, reason: 'ENDED' };
  }
  if (auction.sellerId === bidderId) {
    return { ok: false, reason: 'OWN_AUCTION' };
  }
  const minimum = minNextBid(auction);
  if (!Number.isInteger(amount) || amount < minimum) {
    return { ok: false, reason: 'TOO_LOW', minimum };
  }
  if (!Number.isInteger(bidderCoins) || bidderCoins < amount) {
    return { ok: false, reason: 'INSUFFICIENT_FUNDS', minimum };
  }
  return { ok: true, amount };
}

export interface EscrowMovement {
  /** Coins deducted from the new bidder's balance. */
  debitBidder: number;
  /** Bidder id to refund, or null when nobody held escrow before. */
  refundBidderId: string | null;
  /** Coins credited back to the refunded bidder (0 when none). */
  refundAmount: number;
}

/**
 * Compute the coin movements for a bid that passed `validateBid`.
 *
 * A bidder raising their *own* standing bid only pays the difference — they
 * already escrowed `auction.currentBid`, so charging the full amount again
 * would double-charge them. A new highest bidder pays in full and the
 * previous holder is refunded their entire escrow.
 */
export function escrowMovement(input: {
  auction: Pick<AuctionLike, 'currentBid'>;
  highestBidderId: string | null;
  bidderId: string;
  amount: number;
}): EscrowMovement {
  const { auction, highestBidderId, bidderId, amount } = input;
  if (highestBidderId !== null && highestBidderId === bidderId && auction.currentBid > 0) {
    return { debitBidder: amount - auction.currentBid, refundBidderId: null, refundAmount: 0 };
  }
  return {
    debitBidder: amount,
    refundBidderId: highestBidderId,
    refundAmount: highestBidderId !== null ? auction.currentBid : 0,
  };
}

/**
 * Apply an `EscrowMovement` to in-memory balances.
 *
 * Exists so the refund invariant — the outbid player ends whole, the bidder
 * ends down by exactly their new escrow — is pinned by unit tests rather
 * than trusted to the route's update statements.
 */
export function applyEscrowBalances(input: {
  bidderCoins: number;
  previousBidderCoins: number | null;
  movement: EscrowMovement;
}): { bidderCoins: number; previousBidderCoins: number | null } {
  const { bidderCoins, previousBidderCoins, movement } = input;
  const nextBidder = bidderCoins - movement.debitBidder;
  if (movement.refundBidderId === null || previousBidderCoins === null) {
    return { bidderCoins: nextBidder, previousBidderCoins };
  }
  return {
    bidderCoins: nextBidder,
    previousBidderCoins: previousBidderCoins + movement.refundAmount,
  };
}

export type SettleOutcome =
  | { kind: 'sold'; winnerId: string; price: number }
  | { kind: 'expired_no_bids' }
  | { kind: 'not_due' }
  | { kind: 'not_active' };

/**
 * Decide the fate of an auction at settlement time.
 *
 * `highestBid` is the standing bid (`null` while nobody bid). Anything that
 * is not ACTIVE is already settled; anything whose clock has not run out is
 * left alone — settlement is idempotent, so a retry or a double cron tick
 * settles each auction at most once.
 */
export function settleOutcome(input: {
  auction: Pick<AuctionLike, 'status' | 'expiresAt' | 'currentBid'>;
  highestBid: { bidderId: string; amount: number } | null;
  now?: number;
}): SettleOutcome {
  const { auction, highestBid } = input;
  const now = input.now ?? Date.now();

  if (auction.status !== 'ACTIVE') return { kind: 'not_active' };
  if (!isAuctionExpired(auction.expiresAt, now)) return { kind: 'not_due' };
  if (highestBid === null || auction.currentBid <= 0) return { kind: 'expired_no_bids' };
  return { kind: 'sold', winnerId: highestBid.bidderId, price: auction.currentBid };
}

export interface ListingInput {
  userCardId: string;
  startingBid: number;
  durationHours: number;
}

export type ListingInputError =
  | { ok: false; reason: 'USER_CARD_ID_REQUIRED' }
  | { ok: false; reason: 'BAD_STARTING_BID' }
  | { ok: false; reason: 'BAD_DURATION' };

/**
 * Parse and normalise a create-listing body.
 *
 * Accepts the legacy `minBid` field as an alias for `startingBid` so older
 * clients keep working after the column rename.
 */
export function parseListingInput(body: {
  userCardId?: unknown;
  startingBid?: unknown;
  minBid?: unknown;
  durationHours?: unknown;
}): { ok: true; input: ListingInput } | ListingInputError {
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return { ok: false, reason: 'USER_CARD_ID_REQUIRED' };

  const rawBid = body.startingBid ?? body.minBid;
  const startingBid = typeof rawBid === 'number' ? Math.floor(rawBid) : NaN;
  if (!Number.isInteger(startingBid) || startingBid < AUCTION_MIN_BID) {
    return { ok: false, reason: 'BAD_STARTING_BID' };
  }

  const durationHours =
    typeof body.durationHours === 'number'
      ? Math.floor(body.durationHours)
      : AUCTION_DEFAULT_DURATION_HOURS;
  if (
    !Number.isInteger(durationHours) ||
    durationHours < 1 ||
    durationHours > AUCTION_MAX_DURATION_HOURS
  ) {
    return { ok: false, reason: 'BAD_DURATION' };
  }

  return { ok: true, input: { userCardId, startingBid, durationHours } };
}
