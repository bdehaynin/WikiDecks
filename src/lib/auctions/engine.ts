/**
 * lib/auctions/engine.ts
 * ---------------------------------------------------------------------------
 * Phase-1 Auction House service: atomic database transactions behind the
 * auction routes.
 *
 * ## Spec-name mapping
 *
 * The feature request names things slightly differently from the established
 * schema. Rather than churn the database (and every route) for synonyms, this
 * facade accepts the spec's names and translates them once, at the boundary:
 *
 * | Spec name             | Repository name              | Notes                  |
 * |-----------------------|------------------------------|------------------------|
 * | `startingPrice`       | `startingBid`                | Seller's reserve.      |
 * | `cardId` / `userCardId` | `userCardId`               | Exact copy on sale.    |
 * | `startsAt`            | `createdAt`                  | Listing creation time. |
 * | `BidHistory`          | `Bid` (`bids` table)         | Escrowed-offer ledger. |
 * | `resolveExpiredAuction` | `settleDueAuctions(_, id)` | Idempotent settlement. |
 *
 * ## Atomicity
 *
 * Every function owns exactly one Prisma transaction (see
 * `lib/server/auctions.ts`). The balance check and the coin movement are the
 * *same* statement wherever coins move (`UPDATE ... WHERE coins >= amount`),
 * so concurrent bidders cannot both spend the same coins, and settlement is
 * idempotent - a retry or a double cron tick settles each auction at most
 * once.
 *
 * ## Escrow model
 *
 * A bid *moves* coins, it does not promise them. Placing a bid deducts the
 * full amount immediately; outbidding someone refunds their escrow in the same
 * transaction. Settlement therefore only credits the seller. Buyouts charge
 * the full price, refund the standing bidder, credit the seller minus the 5%
 * burned fee, and move the copy - atomically.
 */

import {
  buyoutAuction as buyoutAuctionTx,
  cancelListing as cancelListingTx,
  createListing,
  placeBid as placeBidTx,
  settleDueAuctions,
  type BuyoutResult,
  type CancelListingResult,
  type CreateListingResult,
  type PlaceBidResult,
  type SettledAuction,
} from '../server/auctions';
import {
  AUCTION_MAX_PRICE,
  AUCTION_MAX_STARTING_BID,
  AUCTION_MAX_DURATION_HOURS,
  AUCTION_MIN_BID,
  minimumBuyout,
  parseListingInput,
} from './index';

// ---------------------------------------------------------------------------
// createAuction
// ---------------------------------------------------------------------------

/** Spec-shaped input: `startingPrice` is the seller's reserve. */
export interface CreateAuctionInput {
  sellerId: string;
  userCardId: string;
  startingPrice: number;
  /** Optional instant-buy price. Null/undefined means auction-only. */
  buyoutPrice?: number | null;
  /** Listing lifetime in hours. Defaults to the house standard (72h). */
  durationHours?: number;
}

export type CreateAuctionInvalid =
  | { ok: false; reason: 'SELLER_ID_REQUIRED' }
  | { ok: false; reason: 'USER_CARD_ID_REQUIRED' }
  | { ok: false; reason: 'BAD_STARTING_PRICE' }
  | { ok: false; reason: 'BAD_BUYOUT' }
  | { ok: false; reason: 'BAD_DURATION' };

/**
 * Validate a `createAuction` call without touching the database.
 *
 * Invalid parameters and their reasons:
 * - `sellerId` missing/blank → `SELLER_ID_REQUIRED`.
 * - `userCardId` missing/blank → `USER_CARD_ID_REQUIRED`.
 * - `startingPrice` not an integer ≥ 1 → `BAD_STARTING_PRICE`.
 * - `buyoutPrice` present and not an integer at least 20% above the reserve →
 *   `BAD_BUYOUT` (a buyout at or near the opening bid would end the auction
 *   for nothing extra).
 * - `durationHours` present and outside 1/6-168 → `BAD_DURATION`.
 */
export function validateCreateAuctionInput(
  input: CreateAuctionInput,
): { ok: true } | CreateAuctionInvalid {
  if (typeof input.sellerId !== 'string' || input.sellerId.trim() === '') {
    return { ok: false, reason: 'SELLER_ID_REQUIRED' };
  }
  if (typeof input.userCardId !== 'string' || input.userCardId.trim() === '') {
    return { ok: false, reason: 'USER_CARD_ID_REQUIRED' };
  }
  const startingPrice =
    typeof input.startingPrice === 'number' ? Math.floor(input.startingPrice) : NaN;
  if (
    !Number.isInteger(startingPrice) ||
    startingPrice < AUCTION_MIN_BID ||
    startingPrice > AUCTION_MAX_STARTING_BID
  ) {
    return { ok: false, reason: 'BAD_STARTING_PRICE' };
  }
  if (input.buyoutPrice !== undefined && input.buyoutPrice !== null) {
    const buyout = typeof input.buyoutPrice === 'number' ? Math.floor(input.buyoutPrice) : NaN;
    if (
      !Number.isInteger(buyout) ||
      buyout < minimumBuyout(startingPrice) ||
      buyout > AUCTION_MAX_PRICE
    ) {
      return { ok: false, reason: 'BAD_BUYOUT' };
    }
  }
  if (input.durationHours !== undefined) {
    const duration = typeof input.durationHours === 'number' ? input.durationHours : NaN;
    if (!Number.isFinite(duration) || duration < 1 / 6 || duration > AUCTION_MAX_DURATION_HOURS) {
      return { ok: false, reason: 'BAD_DURATION' };
    }
  }
  return { ok: true };
}

export type CreateAuctionResult =
  CreateListingResult | { kind: 'invalid'; reason: CreateAuctionInvalid['reason'] };

/**
 * List a copy for auction, moving it into escrow (`UserCard.inAuction = true`).
 *
 * One transaction: ownership check, duplicate-listing check, tier-cap check,
 * row creation, escrow flag. Pure-parameter validation runs first so invalid
 * calls never open a transaction.
 */
export async function createAuction(input: CreateAuctionInput): Promise<CreateAuctionResult> {
  const valid = validateCreateAuctionInput(input);
  if (!valid.ok) return { kind: 'invalid', reason: valid.reason };

  // Defence in depth: the shared parser re-validates the translated shape.
  const parsed = parseListingInput({
    userCardId: input.userCardId,
    startingBid: Math.floor(input.startingPrice),
    buyoutPrice: input.buyoutPrice ?? null,
    durationHours: input.durationHours,
  });
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'USER_CARD_ID_REQUIRED':
        return { kind: 'invalid', reason: 'USER_CARD_ID_REQUIRED' };
      case 'BAD_STARTING_BID':
        return { kind: 'invalid', reason: 'BAD_STARTING_PRICE' };
      case 'BAD_BUYOUT':
        return { kind: 'invalid', reason: 'BAD_BUYOUT' };
      case 'BAD_DURATION':
        return { kind: 'invalid', reason: 'BAD_DURATION' };
    }
  }
  return createListing(input.sellerId, parsed.input);
}

// ---------------------------------------------------------------------------
// placeBid
// ---------------------------------------------------------------------------

export interface PlaceBidInput {
  auctionId: string;
  bidderId: string;
  amount: number;
  /**
   * Optional proxy ceiling: the most the bidder will pay. Above the paid
   * amount it auto-defends later bids; at/below it the bid stands alone.
   */
  maxBid?: number;
}

export type PlaceBidInvalid =
  | { ok: false; reason: 'AUCTION_ID_REQUIRED' }
  | { ok: false; reason: 'BIDDER_ID_REQUIRED' }
  | { ok: false; reason: 'BAD_AMOUNT' }
  | { ok: false; reason: 'BAD_MAX_BID' };

/**
 * Validate a `placeBid` call without touching the database.
 *
 * Invalid parameters: blank `auctionId` → `AUCTION_ID_REQUIRED`, blank
 * `bidderId` → `BIDDER_ID_REQUIRED`, `amount` not an integer ≥ 1 →
 * `BAD_AMOUNT`, `maxBid` present and not an integer at/above `amount` →
 * `BAD_MAX_BID`. Liveness, minimum-raise and balance checks need stored state,
 * so they surface as transactional results (`not_active`, `too_low`,
 * `insufficient`, …) rather than here.
 */
/** Highest bid or maximum bid accepted, kept well inside a 32-bit integer. */
export const MAX_BID_AMOUNT = 1_000_000_000;

export function validatePlaceBidInput(input: PlaceBidInput): { ok: true } | PlaceBidInvalid {
  if (typeof input.auctionId !== 'string' || input.auctionId.trim() === '') {
    return { ok: false, reason: 'AUCTION_ID_REQUIRED' };
  }
  if (typeof input.bidderId !== 'string' || input.bidderId.trim() === '') {
    return { ok: false, reason: 'BIDDER_ID_REQUIRED' };
  }
  // The database stores coins as 32-bit integers: a larger figure would fail
  // as a server error instead of a plain "too high".
  if (
    !Number.isInteger(input.amount) ||
    input.amount < AUCTION_MIN_BID ||
    input.amount > MAX_BID_AMOUNT
  ) {
    return { ok: false, reason: 'BAD_AMOUNT' };
  }
  if (
    input.maxBid !== undefined &&
    (!Number.isInteger(input.maxBid) ||
      input.maxBid < input.amount ||
      input.maxBid > MAX_BID_AMOUNT)
  ) {
    return { ok: false, reason: 'BAD_MAX_BID' };
  }
  return { ok: true };
}

export type PlaceBidEngineResult =
  PlaceBidResult | { kind: 'invalid'; reason: PlaceBidInvalid['reason'] };

/**
 * Escrow a bid atomically: deduct the bidder (full amount, or the raise
 * difference when raising their own standing bid), refund the previous holder,
 * append the `Bid` audit row, and update the standing bid - all in one
 * transaction. A `maxBid` above the amount registers a proxy ceiling that
 * auto-defends later bids; the result reports `defended` when a standing
 * proxy instantly answers, and `extended` when the anti-sniping rule fires.
 */
export async function placeBid(input: PlaceBidInput): Promise<PlaceBidEngineResult> {
  const valid = validatePlaceBidInput(input);
  if (!valid.ok) return { kind: 'invalid', reason: valid.reason };
  return placeBidTx(input.auctionId, input.bidderId, input.amount, input.maxBid);
}

// ---------------------------------------------------------------------------
// buyoutAuction
// ---------------------------------------------------------------------------

export interface BuyoutAuctionInput {
  auctionId: string;
  buyerId: string;
}

export type BuyoutAuctionInvalid =
  { ok: false; reason: 'AUCTION_ID_REQUIRED' } | { ok: false; reason: 'BUYER_ID_REQUIRED' };

/**
 * Validate a `buyoutAuction` call without touching the database.
 *
 * Invalid parameters: blank `auctionId` → `AUCTION_ID_REQUIRED`, blank
 * `buyerId` → `BUYER_ID_REQUIRED`. Priced checks (no buyout offered, funds)
 * need stored state and surface as transactional results.
 */
export function validateBuyoutAuctionInput(
  input: BuyoutAuctionInput,
): { ok: true } | BuyoutAuctionInvalid {
  if (typeof input.auctionId !== 'string' || input.auctionId.trim() === '') {
    return { ok: false, reason: 'AUCTION_ID_REQUIRED' };
  }
  if (typeof input.buyerId !== 'string' || input.buyerId.trim() === '') {
    return { ok: false, reason: 'BUYER_ID_REQUIRED' };
  }
  return { ok: true };
}

export type BuyoutAuctionResult =
  BuyoutResult | { kind: 'invalid'; reason: BuyoutAuctionInvalid['reason'] };

/**
 * Execute an instant buyout in a single transaction: charge the buyer the
 * full price (atomic balance guard), refund the standing bidder's escrow,
 * credit the seller minus the 5% burned fee, move the copy to the buyer (out
 * of escrow), complete the auction, record the `MarketSale`, and cancel rival
 * pending trades pinning the copy.
 */
export async function buyoutAuction(input: BuyoutAuctionInput): Promise<BuyoutAuctionResult> {
  const valid = validateBuyoutAuctionInput(input);
  if (!valid.ok) return { kind: 'invalid', reason: valid.reason };
  return buyoutAuctionTx(input.auctionId, input.buyerId);
}

// ---------------------------------------------------------------------------
// resolveExpiredAuction
// ---------------------------------------------------------------------------

export interface ResolveExpiredAuctionInput {
  auctionId: string;
}

export type ResolveExpiredAuctionInvalid = { ok: false; reason: 'AUCTION_ID_REQUIRED' };

/**
 * Validate a `resolveExpiredAuction` call without touching the database.
 *
 * The only invalid parameter is a blank `auctionId`.
 */
export function validateResolveExpiredAuctionInput(
  input: ResolveExpiredAuctionInput,
): { ok: true } | ResolveExpiredAuctionInvalid {
  if (typeof input.auctionId !== 'string' || input.auctionId.trim() === '') {
    return { ok: false, reason: 'AUCTION_ID_REQUIRED' };
  }
  return { ok: true };
}

export type ResolveExpiredAuctionResult =
  | { kind: 'invalid'; reason: 'AUCTION_ID_REQUIRED' }
  | { kind: 'settled'; auction: SettledAuction }
  | { kind: 'not_due' };

/**
 * Settle one auction if its clock has run out.
 *
 * - Bids present → copy moves to the winner, seller is credited the standing
 *   bid (escrow already left the winner's balance), `MarketSale` recorded.
 * - No bids → `EXPIRED`, copy returns to the seller's active collection
 *   (`inAuction = false`, ownership untouched).
 * - Clock still running or already settled → `not_due` (idempotent: safe to
 *   retry and to run from both cron and page-load settlement).
 */
export async function resolveExpiredAuction(
  input: ResolveExpiredAuctionInput,
  now: Date = new Date(),
): Promise<ResolveExpiredAuctionResult> {
  const valid = validateResolveExpiredAuctionInput(input);
  if (!valid.ok) return { kind: 'invalid', reason: valid.reason };
  const { settled } = await settleDueAuctions(now, input.auctionId);
  const auction = settled.find((row) => row.auctionId === input.auctionId);
  if (!auction) return { kind: 'not_due' };
  return { kind: 'settled', auction };
}

// ---------------------------------------------------------------------------
// Re-exports (pass-throughs, not spec renames)
// ---------------------------------------------------------------------------

export { settleDueAuctions };
export type { CancelListingResult, SettledAuction };

// ---------------------------------------------------------------------------
// cancelAuction
// ---------------------------------------------------------------------------

export interface CancelAuctionInput {
  auctionId: string;
  sellerId: string;
}

export type CancelAuctionInvalid =
  { ok: false; reason: 'AUCTION_ID_REQUIRED' } | { ok: false; reason: 'SELLER_ID_REQUIRED' };

/**
 * Validate a `cancelAuction` call without touching the database.
 *
 * Invalid parameters: blank `auctionId` → `AUCTION_ID_REQUIRED`, blank
 * `sellerId` → `SELLER_ID_REQUIRED`. Ownership, liveness and the
 * bid-committed rule need stored state and surface as transactional results
 * (`forbidden`, `not_active`, `has_bids`).
 */
export function validateCancelAuctionInput(
  input: CancelAuctionInput,
): { ok: true } | CancelAuctionInvalid {
  if (typeof input.auctionId !== 'string' || input.auctionId.trim() === '') {
    return { ok: false, reason: 'AUCTION_ID_REQUIRED' };
  }
  if (typeof input.sellerId !== 'string' || input.sellerId.trim() === '') {
    return { ok: false, reason: 'SELLER_ID_REQUIRED' };
  }
  return { ok: true };
}

export type CancelAuctionResult =
  CancelListingResult | { kind: 'invalid'; reason: CancelAuctionInvalid['reason'] };

/**
 * Withdraw an unbid ACTIVE listing, releasing the copy from escrow
 * (`UserCard.inAuction = false`). Listings holding a bid cannot be
 * cancelled - the bidder's escrow is committed, and the seller's way out is
 * to let the clock run and collect the sale.
 */
export async function cancelAuction(input: CancelAuctionInput): Promise<CancelAuctionResult> {
  const valid = validateCancelAuctionInput(input);
  if (!valid.ok) return { kind: 'invalid', reason: valid.reason };
  return cancelListingTx(input.auctionId, input.sellerId);
}
