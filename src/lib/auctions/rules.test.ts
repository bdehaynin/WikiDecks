/**
 * lib/auctions/rules.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the auction-house rules: minimum bids, bid validation,
 * escrow balance math, settlement outcomes and listing input parsing.
 *
 * Everything here is pure: no database, no network. The property under test
 * is that coins are conserved - the bidder ends down by exactly their new
 * escrow, the outbid player ends whole, and settlement never moves coins for
 * an auction that is not due.
 */

import { describe, expect, it } from 'vitest';

import {
  applyEscrowBalances,
  AUCTION_MAX_DURATION_HOURS,
  AUCTION_MIN_RAISE_BPS,
  escrowMovement,
  isAuctionExpired,
  minimumBuyout,
  minNextBid,
  parseListingInput,
  settleOutcome,
  splitBuyout,
  validateBid,
  type AuctionLike,
} from './index';

const SELLER = 'seller-id';
const BIDDER = 'bidder-id';
const RIVAL = 'rival-id';

function liveAuction(overrides: Partial<AuctionLike> = {}): AuctionLike {
  return {
    status: 'ACTIVE',
    startingBid: 50,
    currentBid: 0,
    sellerId: SELLER,
    expiresAt: new Date(Date.now() + 3_600_000),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Expiry and minimum bids
// ---------------------------------------------------------------------------

describe('isAuctionExpired', () => {
  it('treats past timestamps as expired and future ones as live', () => {
    const now = Date.UTC(2026, 9, 7, 12);
    expect(isAuctionExpired(new Date(now - 1), now)).toBe(true);
    expect(isAuctionExpired(new Date(now + 60_000), now)).toBe(false);
  });

  it('accepts ISO strings as well as Dates', () => {
    const now = Date.UTC(2026, 9, 7, 12);
    expect(isAuctionExpired(new Date(now + 60_000).toISOString(), now)).toBe(false);
  });

  it('expires exactly at the deadline', () => {
    const now = Date.UTC(2026, 9, 7, 12);
    expect(isAuctionExpired(new Date(now), now)).toBe(true);
  });

  it('treats garbage timestamps as expired rather than live', () => {
    expect(isAuctionExpired('not-a-date')).toBe(true);
  });
});

describe('minNextBid', () => {
  it('opens at the seller reserve', () => {
    expect(minNextBid({ startingBid: 50, currentBid: 0 })).toBe(50);
  });

  it('requires a 5% raise over the standing bid afterwards', () => {
    // max(120 + 1, ceil(120 * 1.05)) = max(121, 126) = 126.
    expect(minNextBid({ startingBid: 50, currentBid: 120 })).toBe(126);
  });

  it('keeps penny auctions biddable with a +1 floor', () => {
    // max(1 + 1, ceil(1 * 1.05)) = max(2, 2) = 2.
    expect(minNextBid({ startingBid: 1, currentBid: 1 })).toBe(2);
    expect(AUCTION_MIN_RAISE_BPS).toBe(500);
  });

  it('floors degenerate reserves at one coin', () => {
    expect(minNextBid({ startingBid: 0, currentBid: 0 })).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Bid validation
// ---------------------------------------------------------------------------

describe('validateBid', () => {
  it('accepts a well-formed opening bid', () => {
    expect(
      validateBid({ auction: liveAuction(), bidderId: BIDDER, bidderCoins: 200, amount: 50 }),
    ).toEqual({ ok: true, amount: 50 });
  });

  it('rejects non-ACTIVE auctions before anything else', () => {
    const result = validateBid({
      auction: liveAuction({ status: 'COMPLETED' }),
      bidderId: BIDDER,
      bidderCoins: 10_000,
      amount: 10_000,
    });
    expect(result).toEqual({ ok: false, reason: 'NOT_ACTIVE' });
  });

  it('rejects bids past the deadline', () => {
    const result = validateBid({
      auction: liveAuction({ expiresAt: new Date(Date.now() - 1_000) }),
      bidderId: BIDDER,
      bidderCoins: 10_000,
      amount: 10_000,
    });
    expect(result).toEqual({ ok: false, reason: 'ENDED' });
  });

  it('forbids the seller from bidding on their own listing', () => {
    const result = validateBid({
      auction: liveAuction(),
      bidderId: SELLER,
      bidderCoins: 10_000,
      amount: 10_000,
    });
    expect(result).toEqual({ ok: false, reason: 'OWN_AUCTION' });
  });

  it('enforces the minimum and reports it', () => {
    // Standing bid 100 → minimum is max(101, ceil(105)) = 105.
    const low = validateBid({
      auction: liveAuction({ currentBid: 100 }),
      bidderId: BIDDER,
      bidderCoins: 10_000,
      amount: 104,
    });
    expect(low).toEqual({ ok: false, reason: 'TOO_LOW', minimum: 105 });

    const ok = validateBid({
      auction: liveAuction({ currentBid: 100 }),
      bidderId: BIDDER,
      bidderCoins: 10_000,
      amount: 105,
    });
    expect(ok).toEqual({ ok: true, amount: 105 });
  });

  it('rejects fractional and non-numeric amounts as too low', () => {
    expect(
      validateBid({ auction: liveAuction(), bidderId: BIDDER, bidderCoins: 500, amount: 50.5 }),
    ).toEqual({ ok: false, reason: 'TOO_LOW', minimum: 50 });
    expect(
      validateBid({ auction: liveAuction(), bidderId: BIDDER, bidderCoins: 500, amount: NaN }),
    ).toEqual({ ok: false, reason: 'TOO_LOW', minimum: 50 });
  });

  it('rejects bids the wallet cannot cover', () => {
    expect(
      validateBid({ auction: liveAuction(), bidderId: BIDDER, bidderCoins: 49, amount: 50 }),
    ).toEqual({ ok: false, reason: 'INSUFFICIENT_FUNDS', minimum: 50 });
  });
});

// ---------------------------------------------------------------------------
// Escrow movement and balance math
// ---------------------------------------------------------------------------

describe('escrowMovement', () => {
  it('charges a new bidder in full and refunds the previous holder', () => {
    expect(
      escrowMovement({
        auction: { currentBid: 100 },
        highestBidderId: RIVAL,
        bidderId: BIDDER,
        amount: 120,
      }),
    ).toEqual({ debitBidder: 120, refundBidderId: RIVAL, refundAmount: 100 });
  });

  it('refunds nobody on the opening bid', () => {
    expect(
      escrowMovement({
        auction: { currentBid: 0 },
        highestBidderId: null,
        bidderId: BIDDER,
        amount: 50,
      }),
    ).toEqual({ debitBidder: 50, refundBidderId: null, refundAmount: 0 });
  });

  it('charges only the difference when the holder raises their own bid', () => {
    expect(
      escrowMovement({
        auction: { currentBid: 100 },
        highestBidderId: BIDDER,
        bidderId: BIDDER,
        amount: 130,
      }),
    ).toEqual({ debitBidder: 30, refundBidderId: null, refundAmount: 0 });
  });
});

describe('applyEscrowBalances', () => {
  it('conserves coins across bidder and refunded rival', () => {
    // Bidder 500, rival 300 with 100 escrowed; bidder offers 120.
    const before = 500 + 300;
    const after = applyEscrowBalances({
      bidderCoins: 500,
      previousBidderCoins: 300,
      movement: { debitBidder: 120, refundBidderId: RIVAL, refundAmount: 100 },
    });
    // Bidder down 120, rival up 100: 20 coins stay escrowed, none vanish.
    expect(after.bidderCoins).toBe(380);
    expect(after.previousBidderCoins).toBe(400);
    expect(after.bidderCoins + (after.previousBidderCoins ?? 0)).toBe(before - 20);
  });

  it('leaves the rival untouched on opening bids', () => {
    expect(
      applyEscrowBalances({
        bidderCoins: 500,
        previousBidderCoins: null,
        movement: { debitBidder: 50, refundBidderId: null, refundAmount: 0 },
      }),
    ).toEqual({ bidderCoins: 450, previousBidderCoins: null });
  });

  it('debits only the raise on self-outbids', () => {
    expect(
      applyEscrowBalances({
        bidderCoins: 400,
        previousBidderCoins: null,
        movement: { debitBidder: 30, refundBidderId: null, refundAmount: 0 },
      }),
    ).toEqual({ bidderCoins: 370, previousBidderCoins: null });
  });
});

// ---------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------

describe('settleOutcome', () => {
  const now = Date.UTC(2026, 9, 7, 12);
  const ended: Pick<AuctionLike, 'status' | 'expiresAt' | 'currentBid'> = {
    status: 'ACTIVE',
    expiresAt: new Date(now - 1_000),
    currentBid: 150,
  };

  it('sells to the highest bidder once the clock runs out', () => {
    expect(
      settleOutcome({
        auction: ended,
        highestBid: { bidderId: BIDDER, amount: 150 },
        now,
      }),
    ).toEqual({ kind: 'sold', winnerId: BIDDER, price: 150 });
  });

  it('expires bidless auctions without moving anything', () => {
    expect(settleOutcome({ auction: { ...ended, currentBid: 0 }, highestBid: null, now })).toEqual({
      kind: 'expired_no_bids',
    });
  });

  it('leaves live auctions alone', () => {
    expect(
      settleOutcome({
        auction: { ...ended, expiresAt: new Date(now + 60_000) },
        highestBid: { bidderId: BIDDER, amount: 150 },
        now,
      }),
    ).toEqual({ kind: 'not_due' });
  });

  it('never settles the same auction twice', () => {
    for (const status of ['COMPLETED', 'SOLD', 'CANCELLED', 'EXPIRED']) {
      expect(
        settleOutcome({
          auction: { ...ended, status },
          highestBid: { bidderId: BIDDER, amount: 150 },
          now,
        }),
      ).toEqual({ kind: 'not_active' });
    }
  });
});

// ---------------------------------------------------------------------------
// Listing input parsing
// ---------------------------------------------------------------------------

describe('parseListingInput', () => {
  it('accepts a complete body and defaults the duration', () => {
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 50 })).toEqual({
      ok: true,
      input: { userCardId: 'copy-1', startingBid: 50, buyoutPrice: null, durationHours: 72 },
    });
  });

  it('floors fractional bids and accepts explicit durations', () => {
    expect(
      parseListingInput({ userCardId: 'copy-1', startingBid: 50.9, durationHours: 24 }),
    ).toEqual({
      ok: true,
      input: { userCardId: 'copy-1', startingBid: 50, buyoutPrice: null, durationHours: 24 },
    });
  });

  it('accepts the legacy minBid alias', () => {
    expect(parseListingInput({ userCardId: 'copy-1', minBid: 75 })).toEqual({
      ok: true,
      input: { userCardId: 'copy-1', startingBid: 75, buyoutPrice: null, durationHours: 72 },
    });
  });

  it('accepts a buyout above the reserve and rejects one at or below it', () => {
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 50, buyoutPrice: 200 })).toEqual({
      ok: true,
      input: { userCardId: 'copy-1', startingBid: 50, buyoutPrice: 200, durationHours: 72 },
    });
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 50, buyoutPrice: 50 })).toEqual({
      ok: false,
      reason: 'BAD_BUYOUT',
    });
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 50, buyoutPrice: 10 })).toEqual({
      ok: false,
      reason: 'BAD_BUYOUT',
    });
  });

  it('requires a Buy now price at least 20% above the starting price', () => {
    expect(minimumBuyout(50)).toBe(60);
    expect(minimumBuyout(10)).toBe(12);
    expect(minimumBuyout(7)).toBe(9);
    expect(minimumBuyout(1)).toBe(2);
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 50, buyoutPrice: 60 })).toEqual({
      ok: true,
      input: { userCardId: 'copy-1', startingBid: 50, buyoutPrice: 60, durationHours: 72 },
    });
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 50, buyoutPrice: 59 })).toEqual({
      ok: false,
      reason: 'BAD_BUYOUT',
    });
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 10, buyoutPrice: 12 }).ok).toBe(
      true,
    );
  });

  it('rejects missing copies, sub-coin bids and wild durations', () => {
    expect(parseListingInput({ startingBid: 50 })).toEqual({
      ok: false,
      reason: 'USER_CARD_ID_REQUIRED',
    });
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 0 })).toEqual({
      ok: false,
      reason: 'BAD_STARTING_BID',
    });
    expect(parseListingInput({ userCardId: 'copy-1' })).toEqual({
      ok: false,
      reason: 'BAD_STARTING_BID',
    });
    expect(parseListingInput({ userCardId: 'copy-1', startingBid: 10, durationHours: 0 })).toEqual({
      ok: false,
      reason: 'BAD_DURATION',
    });
    expect(
      parseListingInput({
        userCardId: 'copy-1',
        startingBid: 10,
        durationHours: AUCTION_MAX_DURATION_HOURS + 1,
      }),
    ).toEqual({ ok: false, reason: 'BAD_DURATION' });
  });
});

// ---------------------------------------------------------------------------
// Buyout fee split
// ---------------------------------------------------------------------------

describe('splitBuyout', () => {
  it('takes 5% and credits the seller the rest', () => {
    expect(splitBuyout(1000)).toEqual({ price: 1000, fee: 50, sellerReceives: 950 });
  });

  it('conserves coins: fee plus seller proceeds equal the price', () => {
    for (const price of [1, 7, 19, 100, 999, 10_000]) {
      const split = splitBuyout(price);
      expect(split.fee + split.sellerReceives).toBe(price);
    }
  });

  it('rounds the fee down so dust buyouts stay fee-free', () => {
    expect(splitBuyout(1)).toEqual({ price: 1, fee: 0, sellerReceives: 1 });
    expect(splitBuyout(19)).toEqual({ price: 19, fee: 0, sellerReceives: 19 });
  });
});

it('accepts the 10-minute and 30-minute listing choices without rounding them to zero', () => {
  for (const durationHours of [1 / 6, 0.5]) {
    expect(parseListingInput({ userCardId: 'copy', startingBid: 10, durationHours })).toMatchObject(
      { ok: true, input: { durationHours } },
    );
  }
});
