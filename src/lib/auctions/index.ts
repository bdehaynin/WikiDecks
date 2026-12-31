/**
 * lib/auctions/index.ts
 * ---------------------------------------------------------------------------
 * Auction-house rules: minimum bids, bid validation, escrow balance math and
 * settlement outcomes.
 *
 * Pure module - no I/O, no database - so the money-movement rules are
 * unit-testable without a database. The routes in `src/app/api/auctions/*`
 * enforce these rules inside Prisma transactions; this file only computes the
 * answers from stored state.
 *
 * ## Escrow model
 *
 * A bid *moves* coins, it does not promise them. Placing a bid deducts the
 * full bid amount from the bidder immediately; outbidding someone refunds
 * their escrowed amount in the same transaction. Settlement therefore only
 * credits the seller - the winner's coins left their balance when they bid,
 * and every loser has already been refunded.
 */

export const AUCTION_MIN_BID = 1;

/** Seller-set reserve limit for new auctions. */
export const AUCTION_MAX_STARTING_BID = 99_999;

/** PostgreSQL/Prisma `Int` maximum used by coin balances and auction prices. */
export const AUCTION_MAX_PRICE = 2_147_483_647;

/**
 * Minimum raise over the standing bid, in basis points (500 = 5%).
 *
 * Raises must beat both +1 coin (so penny auctions stay biddable) and +5%
 * (so whales cannot snipe a 10,000-coin listing for 10,001). Whichever is
 * larger wins.
 */
export const AUCTION_MIN_RAISE_BPS = 500;

/**
 * Marketplace fee on every sale, in basis points (500 = 5%). Burned -
 * credited to nobody - as a coin sink against economy inflation. The buyer
 * pays the price they bid; the fee comes out of what the seller receives.
 */
export const MARKETPLACE_FEE_BPS = 500;

/** The seller's part of the final price, in percent, for player-facing text. */
export const SELLER_SHARE_PERCENT = 100 - MARKETPLACE_FEE_BPS / 100;

/** Default listing duration when the client omits it. */
export const AUCTION_DEFAULT_DURATION_HOURS = 72;

/** Upper bound on listing duration (one week). */
export const AUCTION_MAX_DURATION_HOURS = 168;

/**
 * Anti-sniping: a valid bid landing this close to the clock extends the
 * listing instead of ending it mid-click. Owner's rule (2026-12-31): a bid in
 * the last 30 seconds puts the clock back to one minute.
 */
export const SNIPE_WINDOW_MS = 30_000;

/** Closing time granted by an anti-sniping extension, from the bid moment. */
export const SNIPE_EXTENSION_MS = 60_000;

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
 * the standing bid by at least 1 coin *and* at least 5%, whichever demands
 * more. Raises are rounded up so fractional thresholds never admit a bid
 * below the true +5% line.
 */
export function minNextBid(auction: Pick<AuctionLike, 'startingBid' | 'currentBid'>): number {
  if (auction.currentBid > 0) {
    return Math.max(
      auction.currentBid + 1,
      Math.ceil((auction.currentBid * (10_000 + AUCTION_MIN_RAISE_BPS)) / 10_000),
    );
  }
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
 * `ENDED` rather than `TOO_LOW`), then ownership, then price, then funds -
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
 * A bidder raising their *own* standing bid only pays the difference - they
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
 * Exists so the refund invariant - the outbid player ends whole, the bidder
 * ends down by exactly their new escrow - is pinned by unit tests rather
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
 * left alone - settlement is idempotent, so a retry or a double cron tick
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

/**
 * A seller's Buy now price must be at least 20% above the starting price, so
 * the instant price stays a premium over bidding. Integer maths avoids float
 * error (10 × 1.2 is not exactly 12 in floating point).
 */
export function minimumBuyout(startingBid: number): number {
  return Math.ceil((startingBid * 6) / 5);
}

export interface ListingInput {
  userCardId: string;
  startingBid: number;
  /** Optional instant-buy price. Null = auction-only. */
  buyoutPrice: number | null;
  durationHours: number;
}

export type ListingInputError =
  | { ok: false; reason: 'USER_CARD_ID_REQUIRED' }
  | { ok: false; reason: 'BAD_STARTING_BID' }
  | { ok: false; reason: 'BAD_BUYOUT' }
  | { ok: false; reason: 'BAD_DURATION' };

/**
 * Parse and normalise a create-listing body.
 *
 * Accepts the legacy `minBid` field as an alias for `startingBid` so older
 * clients keep working after the column rename. A buyout price, when given,
 * must be an integer at least 20% above the reserve (`minimumBuyout`) - a
 * buyout at or near the opening bid would let the first bidder end the
 * auction for almost nothing extra.
 */
export function parseListingInput(body: {
  userCardId?: unknown;
  startingBid?: unknown;
  minBid?: unknown;
  buyoutPrice?: unknown;
  durationHours?: unknown;
}): { ok: true; input: ListingInput } | ListingInputError {
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return { ok: false, reason: 'USER_CARD_ID_REQUIRED' };

  const rawBid = body.startingBid ?? body.minBid;
  const startingBid = typeof rawBid === 'number' ? Math.floor(rawBid) : NaN;
  if (
    !Number.isInteger(startingBid) ||
    startingBid < AUCTION_MIN_BID ||
    startingBid > AUCTION_MAX_STARTING_BID
  ) {
    return { ok: false, reason: 'BAD_STARTING_BID' };
  }

  let buyoutPrice: number | null = null;
  if (body.buyoutPrice !== undefined && body.buyoutPrice !== null) {
    const parsed = typeof body.buyoutPrice === 'number' ? Math.floor(body.buyoutPrice) : NaN;
    if (
      !Number.isInteger(parsed) ||
      parsed < minimumBuyout(startingBid) ||
      parsed > AUCTION_MAX_PRICE
    ) {
      return { ok: false, reason: 'BAD_BUYOUT' };
    }
    buyoutPrice = parsed;
  }

  const durationHours =
    typeof body.durationHours === 'number'
      ? body.durationHours === 1 / 6 || body.durationHours === 0.5
        ? body.durationHours
        : Math.floor(body.durationHours)
      : AUCTION_DEFAULT_DURATION_HOURS;
  if (
    !Number.isFinite(durationHours) ||
    durationHours < 1 / 6 ||
    durationHours > AUCTION_MAX_DURATION_HOURS
  ) {
    return { ok: false, reason: 'BAD_DURATION' };
  }

  return { ok: true, input: { userCardId, startingBid, buyoutPrice, durationHours } };
}

export interface SaleSplit {
  /** What the buyer pays. */
  price: number;
  /** Marketplace fee, burned as a coin sink. */
  fee: number;
  /** What the seller is credited. */
  sellerReceives: number;
}

/**
 * Split a sale price into buyer cost, burned fee and seller proceeds.
 *
 * The fee rounds down, so the seller is never shorted by a fraction and a
 * sale under 20 coins stays fee-free rather than rounding against someone.
 */
export function splitSale(price: number): SaleSplit {
  const fee = Math.floor((price * MARKETPLACE_FEE_BPS) / 10_000);
  return { price, fee, sellerReceives: price - fee };
}

export type BuyoutRejection =
  'NOT_ACTIVE' | 'ENDED' | 'OWN_AUCTION' | 'NO_BUYOUT' | 'INSUFFICIENT_FUNDS';

export type BuyoutValidation = { ok: true; price: number } | { ok: false; reason: BuyoutRejection };

/**
 * Decide whether an instant buyout may proceed, before any coins move.
 *
 * Same check order as `validateBid` (lifecycle, ownership, offer, funds)
 * so both entry points report the same way. Unlike bidding there is no
 * minimum to compute - the price is the seller's fixed offer.
 */
export function validateBuyout(input: {
  auction: AuctionLike & { buyoutPrice: number | null };
  buyerId: string;
  /** Current coin balance of the buyer (before payment). */
  buyerCoins: number;
  now?: number;
}): BuyoutValidation {
  const { auction, buyerId, buyerCoins } = input;
  const now = input.now ?? Date.now();

  if (auction.status !== 'ACTIVE') {
    return { ok: false, reason: 'NOT_ACTIVE' };
  }
  if (isAuctionExpired(auction.expiresAt, now)) {
    return { ok: false, reason: 'ENDED' };
  }
  if (auction.sellerId === buyerId) {
    return { ok: false, reason: 'OWN_AUCTION' };
  }
  const price = auction.buyoutPrice;
  if (price === null || !Number.isInteger(price) || price <= 0) {
    return { ok: false, reason: 'NO_BUYOUT' };
  }
  if (!Number.isInteger(buyerCoins) || buyerCoins < price) {
    return { ok: false, reason: 'INSUFFICIENT_FUNDS' };
  }
  return { ok: true, price };
}
