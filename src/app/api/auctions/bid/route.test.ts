/** What a player reads after each way a bid can end, and who hears about it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { placeBid } from '@/lib/auctions/engine';
import { getCurrentUserId } from '@/lib/auth/session';
import { lotAfterBid } from '@/lib/server/lot-standing';
import { notePlayed } from '@/lib/server/note-played';
import { notifyOutbid } from '@/lib/server/outbid-notice';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/auctions/engine', () => ({ placeBid: vi.fn() }));
vi.mock('@/lib/server/lot-standing', () => ({ lotAfterBid: vi.fn() }));
vi.mock('@/lib/server/note-played', () => ({ notePlayed: vi.fn() }));
vi.mock('@/lib/server/outbid-notice', () => ({ notifyOutbid: vi.fn() }));

const bid = (body: unknown) =>
  POST(
    new Request('http://localhost/api/auctions/bid', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u-1');
  vi.mocked(lotAfterBid).mockResolvedValue({ lot: 'now' } as never);
});

describe('POST /api/auctions/bid', () => {
  it('requires sign-in', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await bid({ auctionId: 'a-1', amount: 10 })).status).toBe(401);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it.each([
    [{ amount: 10 }],
    [{ auctionId: 'a-1' }],
    [{ auctionId: 'a-1', amount: '10' }],
    [{ auctionId: 'a-1', amount: 0.9 }],
    [{ auctionId: 'a-1', amount: -5 }],
    [{ auctionId: 'a-1', amount: 10, maxBid: 9 }],
    [{ auctionId: 'a-1', amount: 10, maxBid: '50' }],
  ])('refuses %j before any coin moves', async (body) => {
    expect((await bid(body)).status).toBe(400);
    expect(placeBid).not.toHaveBeenCalled();
  });

  it('bids whole WikiCoins only', async () => {
    vi.mocked(placeBid).mockResolvedValue({ kind: 'not_found' } as never);
    await bid({ auctionId: 'a-1', amount: 10.9, maxBid: 20.9 });
    expect(placeBid).toHaveBeenCalledWith({
      auctionId: 'a-1',
      bidderId: 'u-1',
      amount: 10,
      maxBid: 20,
    });
  });

  it.each([
    [{ kind: 'not_found' }, 404, undefined],
    [{ kind: 'own_auction' }, 403, undefined],
    [{ kind: 'insufficient', minimum: 12 }, 402, { code: 'INSUFFICIENT_FUNDS', minimum: 12 }],
    [{ kind: 'over_limit', limit: 100 }, 403, { code: 'BID_LIMIT', limit: 100 }],
    // These four send the lot as it stands, so the page shows the new price at once.
    [{ kind: 'not_active' }, 410, { lot: 'now' }],
    [{ kind: 'ended' }, 410, { code: 'AUCTION_ENDED', lot: 'now' }],
    [{ kind: 'too_low', minimum: 12 }, 409, { code: 'BID_TOO_LOW', minimum: 12, lot: 'now' }],
    [{ kind: 'outpaced' }, 409, { code: 'OUTPACED', lot: 'now' }],
  ])('answers %j', async (result, status, extra) => {
    vi.mocked(placeBid).mockResolvedValue(result as never);
    const response = await bid({ auctionId: 'a-1', amount: 10 });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: expect.any(String), ...extra });
    expect(notifyOutbid).not.toHaveBeenCalled();
    expect(notePlayed).not.toHaveBeenCalled();
  });

  it('tells the player who was just outbid, and nobody on a first bid', async () => {
    const won = {
      kind: 'ok',
      auctionId: 'a-1',
      amount: 10,
      coinsRemaining: 90,
      outbidBidderId: null,
      expiresAt: new Date('2027-01-03T00:00:00Z'),
    };
    vi.mocked(placeBid).mockResolvedValueOnce(won as never);
    const first = await bid({ auctionId: 'a-1', amount: 10 });
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ amount: 10, coinsRemaining: 90, lot: 'now' });
    expect(notifyOutbid).not.toHaveBeenCalled();

    vi.mocked(placeBid).mockResolvedValueOnce({ ...won, outbidBidderId: 'u-2' } as never);
    await bid({ auctionId: 'a-1', amount: 10 });
    expect(notifyOutbid).toHaveBeenCalledExactlyOnceWith('u-2', 'a-1', 10);
  });
});
