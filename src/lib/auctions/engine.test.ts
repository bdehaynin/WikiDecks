/**
 * lib/auctions/engine.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the Phase-1 auction engine facade.
 *
 * No database, no network. The transactional bodies live in
 * `lib/server/auctions.ts` (mocked here); what this pins down is the engine's
 * own contract:
 *
 *   1. Every invalid parameter is rejected *before* any transaction opens
 *      (the mocked internals are never called).
 *   2. Spec names are translated once, at the boundary (`startingPrice` →
 *      `startingBid`).
 *   3. Settlement results are mapped to the spec's `settled` / `not_due`
 *      outcomes.
 *
 * Race conditions, escrow conservation and balance guards are covered by the
 * atomic `UPDATE ... WHERE coins >= amount` pattern in the server module and
 * by `rules.test.ts`; they need a live database and cannot run here.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buyoutAuction,
  cancelAuction,
  createAuction,
  placeBid,
  resolveExpiredAuction,
  validateBuyoutAuctionInput,
  validateCancelAuctionInput,
  validateCreateAuctionInput,
  validatePlaceBidInput,
  validateResolveExpiredAuctionInput,
} from './engine';
import {
  buyoutAuction as buyoutAuctionTx,
  createListing,
  placeBid as placeBidTx,
  settleDueAuctions,
} from '../server/auctions';

vi.mock('../server/auctions', () => ({
  createListing: vi.fn(),
  placeBid: vi.fn(),
  buyoutAuction: vi.fn(),
  settleDueAuctions: vi.fn(),
  cancelListing: vi.fn(),
}));

const mockedCreateListing = vi.mocked(createListing);
const mockedPlaceBid = vi.mocked(placeBidTx);
const mockedBuyout = vi.mocked(buyoutAuctionTx);
const mockedSettle = vi.mocked(settleDueAuctions);

beforeEach(() => {
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// createAuction validation (the invalid parameters)
// ---------------------------------------------------------------------------

describe('validateCreateAuctionInput', () => {
  const valid = { sellerId: 'seller-1', userCardId: 'copy-1', startingPrice: 50 };

  it('accepts a minimal valid listing', () => {
    expect(validateCreateAuctionInput(valid)).toEqual({ ok: true });
  });

  it('accepts a full listing with buyout and duration', () => {
    expect(validateCreateAuctionInput({ ...valid, buyoutPrice: 200, durationHours: 24 })).toEqual({
      ok: true,
    });
  });

  it('rejects a missing seller', () => {
    expect(validateCreateAuctionInput({ ...valid, sellerId: '' })).toEqual({
      ok: false,
      reason: 'SELLER_ID_REQUIRED',
    });
  });

  it('rejects a missing copy', () => {
    expect(validateCreateAuctionInput({ ...valid, userCardId: '  ' })).toEqual({
      ok: false,
      reason: 'USER_CARD_ID_REQUIRED',
    });
  });

  it.each([0, -10, NaN, 'fifty'])('rejects a bad starting price %p', (startingPrice) => {
    expect(
      validateCreateAuctionInput({ ...valid, startingPrice: startingPrice as number }),
    ).toEqual({ ok: false, reason: 'BAD_STARTING_PRICE' });
  });

  it('floors a fractional starting price instead of rejecting it', () => {
    // Same convention as parseListingInput: 50.9 is listed at a 50 reserve.
    expect(validateCreateAuctionInput({ ...valid, startingPrice: 50.9 })).toEqual({ ok: true });
  });

  it.each([59, 55, 51, 50, 49, 0, -5, 50.5])(
    'rejects a buyout of %p at reserve 50',
    (buyoutPrice) => {
      expect(validateCreateAuctionInput({ ...valid, buyoutPrice })).toEqual({
        ok: false,
        reason: 'BAD_BUYOUT',
      });
    },
  );

  it('accepts a buyout exactly 20% above the reserve', () => {
    expect(validateCreateAuctionInput({ ...valid, buyoutPrice: 60 })).toEqual({ ok: true });
  });

  it.each([0, 0.1, -1, 169, 10_000, NaN])('rejects a duration of %p hours', (durationHours) => {
    expect(
      validateCreateAuctionInput({ ...valid, durationHours: durationHours as number }),
    ).toEqual({ ok: false, reason: 'BAD_DURATION' });
  });

  it('floors a fractional duration instead of rejecting it', () => {
    expect(validateCreateAuctionInput({ ...valid, durationHours: 24.9 })).toEqual({ ok: true });
  });

  it.each([1 / 6, 0.5])('accepts a short auction duration of %p hours', (durationHours) => {
    expect(validateCreateAuctionInput({ ...valid, durationHours })).toEqual({ ok: true });
  });

  it('takes a price and a length right at their limits, and nothing past them', () => {
    const answer = (change: object) => {
      const result = validateCreateAuctionInput({ ...valid, ...change });
      return result.ok ? 'ok' : result.reason;
    };
    expect([0, 1, 99_999, 100_000].map((startingPrice) => answer({ startingPrice }))).toEqual([
      'BAD_STARTING_PRICE',
      'ok',
      'ok',
      'BAD_STARTING_PRICE',
    ]);
    expect([0.1, 1 / 6, 168, 168.1].map((durationHours) => answer({ durationHours }))).toEqual([
      'BAD_DURATION',
      'ok',
      'ok',
      'BAD_DURATION',
    ]);
  });
});

describe('createAuction', () => {
  it('never opens a transaction for invalid parameters', async () => {
    const result = await createAuction({ sellerId: '', userCardId: 'copy-1', startingPrice: 50 });
    expect(result).toEqual({ kind: 'invalid', reason: 'SELLER_ID_REQUIRED' });
    expect(mockedCreateListing).not.toHaveBeenCalled();
  });

  it('translates startingPrice to the stored startingBid shape', async () => {
    mockedCreateListing.mockResolvedValue({
      kind: 'ok',
      auction: {
        id: 'a-1',
        startingBid: 50,
        buyoutPrice: 200,
        expiresAt: new Date(),
        status: 'ACTIVE',
      },
      cap: 10,
    });
    const result = await createAuction({
      sellerId: 'seller-1',
      userCardId: 'copy-1',
      startingPrice: 50,
      buyoutPrice: 200,
      durationHours: 24,
    });
    expect(mockedCreateListing).toHaveBeenCalledTimes(1);
    expect(mockedCreateListing).toHaveBeenCalledWith('seller-1', {
      userCardId: 'copy-1',
      startingBid: 50,
      buyoutPrice: 200,
      durationHours: 24,
    });
    expect(result).toEqual(expect.objectContaining({ kind: 'ok' }));
  });

  it.each([1 / 6, 0.5])(
    'preserves short duration of %p hours when creating listing',
    async (durationHours) => {
      mockedCreateListing.mockResolvedValue({
        kind: 'ok',
        auction: {
          id: 'a-1',
          startingBid: 50,
          buyoutPrice: null,
          expiresAt: new Date(),
          status: 'ACTIVE',
        },
        cap: 10,
      });
      await createAuction({
        sellerId: 'seller-1',
        userCardId: 'copy-1',
        startingPrice: 50,
        durationHours,
      });
      expect(mockedCreateListing).toHaveBeenCalledWith('seller-1', {
        userCardId: 'copy-1',
        startingBid: 50,
        buyoutPrice: null,
        durationHours,
      });
    },
  );
});

// ---------------------------------------------------------------------------
// placeBid validation + delegation
// ---------------------------------------------------------------------------

describe('validatePlaceBidInput', () => {
  it('accepts a well-formed bid', () => {
    expect(validatePlaceBidInput({ auctionId: 'a-1', bidderId: 'b-1', amount: 105 })).toEqual({
      ok: true,
    });
  });

  it('names each invalid parameter', () => {
    expect(validatePlaceBidInput({ auctionId: '', bidderId: 'b-1', amount: 105 })).toEqual({
      ok: false,
      reason: 'AUCTION_ID_REQUIRED',
    });
    expect(validatePlaceBidInput({ auctionId: 'a-1', bidderId: '', amount: 105 })).toEqual({
      ok: false,
      reason: 'BIDDER_ID_REQUIRED',
    });
    for (const amount of [0, -5, 10.5, NaN]) {
      expect(validatePlaceBidInput({ auctionId: 'a-1', bidderId: 'b-1', amount })).toEqual({
        ok: false,
        reason: 'BAD_AMOUNT',
      });
    }
  });

  it('takes a bid and a highest bid right at their limits, and not one coin past', () => {
    const top = 1_000_000_000;
    const answer = (amount: number, maxBid?: number) => {
      const result = validatePlaceBidInput({ auctionId: 'a-1', bidderId: 'b-1', amount, maxBid });
      return result.ok ? 'ok' : result.reason;
    };
    expect([answer(1), answer(top), answer(top + 1)]).toEqual(['ok', 'ok', 'BAD_AMOUNT']);
    expect([answer(50, 49), answer(50, 50)]).toEqual(['BAD_MAX_BID', 'ok']);
    expect([answer(50, top), answer(50, top + 1)]).toEqual(['ok', 'BAD_MAX_BID']);
  });
});

describe('placeBid', () => {
  it('never opens a transaction for invalid parameters', async () => {
    const result = await placeBid({ auctionId: 'a-1', bidderId: 'b-1', amount: 0 });
    expect(result).toEqual({ kind: 'invalid', reason: 'BAD_AMOUNT' });
    expect(mockedPlaceBid).not.toHaveBeenCalled();
  });

  it('delegates valid bids to the atomic escrow transaction', async () => {
    mockedPlaceBid.mockResolvedValue({
      kind: 'ok',
      auctionId: 'a-1',
      amount: 105,
      coinsRemaining: 895,
      outbidBidderId: null,
      extended: false,
      defended: false,
      leadingBid: 105,
      expiresAt: new Date('2026-12-20T00:00:00Z'),
    });
    const result = await placeBid({ auctionId: 'a-1', bidderId: 'b-1', amount: 105 });
    expect(mockedPlaceBid).toHaveBeenCalledWith('a-1', 'b-1', 105, undefined);
    expect(result).toEqual(
      expect.objectContaining({ kind: 'ok', amount: 105, coinsRemaining: 895 }),
    );
  });

  it('rejects a ceiling below the bid', async () => {
    const result = await placeBid({ auctionId: 'a-1', bidderId: 'b-1', amount: 105, maxBid: 100 });
    expect(result).toEqual({ kind: 'invalid', reason: 'BAD_MAX_BID' });
    expect(mockedPlaceBid).not.toHaveBeenCalled();
  });

  it('forwards a proxy ceiling to the transaction', async () => {
    mockedPlaceBid.mockResolvedValue({
      kind: 'ok',
      auctionId: 'a-1',
      amount: 105,
      coinsRemaining: 700,
      outbidBidderId: null,
      extended: false,
      defended: false,
      leadingBid: 105,
      expiresAt: new Date('2026-12-20T00:00:00Z'),
    });
    await placeBid({ auctionId: 'a-1', bidderId: 'b-1', amount: 105, maxBid: 200 });
    expect(mockedPlaceBid).toHaveBeenCalledWith('a-1', 'b-1', 105, 200);
  });
});

// ---------------------------------------------------------------------------
// buyoutAuction validation + delegation
// ---------------------------------------------------------------------------

describe('validateBuyoutAuctionInput', () => {
  it('accepts a well-formed buyout', () => {
    expect(validateBuyoutAuctionInput({ auctionId: 'a-1', buyerId: 'b-1' })).toEqual({
      ok: true,
    });
  });

  it('names each invalid parameter', () => {
    expect(validateBuyoutAuctionInput({ auctionId: '', buyerId: 'b-1' })).toEqual({
      ok: false,
      reason: 'AUCTION_ID_REQUIRED',
    });
    expect(validateBuyoutAuctionInput({ auctionId: 'a-1', buyerId: '' })).toEqual({
      ok: false,
      reason: 'BUYER_ID_REQUIRED',
    });
  });
});

describe('buyoutAuction', () => {
  it('never opens a transaction for invalid parameters', async () => {
    const result = await buyoutAuction({ auctionId: 'a-1', buyerId: '' });
    expect(result).toEqual({ kind: 'invalid', reason: 'BUYER_ID_REQUIRED' });
    expect(mockedBuyout).not.toHaveBeenCalled();
  });

  it('delegates valid buyouts to the atomic transfer transaction', async () => {
    mockedBuyout.mockResolvedValue({
      kind: 'ok',
      auctionId: 'a-1',
      price: 1000,
      fee: 50,
      sellerReceives: 950,
      coinsRemaining: 100,
      invalidatedTrades: 0,
      refundedBidderId: null,
    });
    const result = await buyoutAuction({ auctionId: 'a-1', buyerId: 'b-1' });
    expect(mockedBuyout).toHaveBeenCalledWith('a-1', 'b-1');
    // 5% fee conservation survives the delegation boundary.
    expect(result).toEqual(
      expect.objectContaining({ kind: 'ok', price: 1000, fee: 50, sellerReceives: 950 }),
    );
  });
});

// ---------------------------------------------------------------------------
// resolveExpiredAuction validation + mapping
// ---------------------------------------------------------------------------

describe('validateResolveExpiredAuctionInput', () => {
  it('accepts a well-formed id and rejects a blank one', () => {
    expect(validateResolveExpiredAuctionInput({ auctionId: 'a-1' })).toEqual({ ok: true });
    expect(validateResolveExpiredAuctionInput({ auctionId: '' })).toEqual({
      ok: false,
      reason: 'AUCTION_ID_REQUIRED',
    });
  });
});

describe('resolveExpiredAuction', () => {
  it('never queries for an invalid id', async () => {
    const result = await resolveExpiredAuction({ auctionId: '  ' });
    expect(result).toEqual({ kind: 'invalid', reason: 'AUCTION_ID_REQUIRED' });
    expect(mockedSettle).not.toHaveBeenCalled();
  });

  it('reports not_due when the auction is live or already settled', async () => {
    mockedSettle.mockResolvedValue({ settled: [], failed: 0 });
    const now = new Date('2026-10-07T12:00:00Z');
    const result = await resolveExpiredAuction({ auctionId: 'a-1' }, now);
    expect(mockedSettle).toHaveBeenCalledWith(now, 'a-1');
    expect(result).toEqual({ kind: 'not_due' });
  });

  it('maps a sold settlement through', async () => {
    mockedSettle.mockResolvedValue({
      failed: 0,
      settled: [{ auctionId: 'a-1', outcome: 'sold', price: 150, fee: 7, winnerId: 'b-1' }],
    });
    const result = await resolveExpiredAuction({ auctionId: 'a-1' });
    expect(result).toEqual({
      kind: 'settled',
      auction: { auctionId: 'a-1', outcome: 'sold', price: 150, fee: 7, winnerId: 'b-1' },
    });
  });

  it('maps a bidless expiry through (card returns to seller)', async () => {
    mockedSettle.mockResolvedValue({
      failed: 0,
      settled: [{ auctionId: 'a-1', outcome: 'expired', price: null, fee: null, winnerId: null }],
    });
    const result = await resolveExpiredAuction({ auctionId: 'a-1' });
    expect(result).toEqual({
      kind: 'settled',
      auction: { auctionId: 'a-1', outcome: 'expired', price: null, fee: null, winnerId: null },
    });
  });
});

// ---------------------------------------------------------------------------
// cancelAuction validation + delegation
// ---------------------------------------------------------------------------

describe('validateCancelAuctionInput', () => {
  it('accepts a well-formed cancellation', () => {
    expect(validateCancelAuctionInput({ auctionId: 'a-1', sellerId: 's-1' })).toEqual({
      ok: true,
    });
  });

  it('names each invalid parameter', () => {
    expect(validateCancelAuctionInput({ auctionId: '', sellerId: 's-1' })).toEqual({
      ok: false,
      reason: 'AUCTION_ID_REQUIRED',
    });
    expect(validateCancelAuctionInput({ auctionId: 'a-1', sellerId: '' })).toEqual({
      ok: false,
      reason: 'SELLER_ID_REQUIRED',
    });
  });
});

describe('cancelAuction', () => {
  it('never opens a transaction for invalid parameters', async () => {
    const { cancelListing } = await import('../server/auctions');
    const result = await cancelAuction({ auctionId: '', sellerId: 's-1' });
    expect(result).toEqual({ kind: 'invalid', reason: 'AUCTION_ID_REQUIRED' });
    expect(vi.mocked(cancelListing)).not.toHaveBeenCalled();
  });

  it('delegates valid cancellations to the atomic transaction', async () => {
    const { cancelListing } = await import('../server/auctions');
    vi.mocked(cancelListing).mockResolvedValue({ kind: 'ok', auctionId: 'a-1' });
    const result = await cancelAuction({ auctionId: 'a-1', sellerId: 's-1' });
    expect(cancelListing).toHaveBeenCalledWith('a-1', 's-1');
    expect(result).toEqual({ kind: 'ok', auctionId: 'a-1' });
  });
});
