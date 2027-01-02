import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auction: { findUnique: vi.fn() },
  profileWishlist: { findMany: vi.fn() },
  sendWebPush: vi.fn(),
  pushPublicKey: vi.fn(() => 'key'),
  linkWishlistCards: vi.fn(),
}));

const pace = vi.hoisted(() => ({ attempt: vi.fn(async () => ({ allowed: true })) }));
vi.mock('./shared-rate-limit', () => ({ wishlistAlertLimiter: pace }));
vi.mock('@/lib/server/wishlist-links', () => ({ linkWishlistCards: mocks.linkWishlistCards }));

vi.mock('@/lib/server/email-notices', () => ({
  emailAuctionNotice: vi.fn(),
  soldEmail: () => ({}),
}));
vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { auction: mocks.auction, profileWishlist: mocks.profileWishlist },
}));
vi.mock('@/lib/server/web-push', () => ({
  sendWebPush: mocks.sendWebPush,
  pushPublicKey: mocks.pushPublicKey,
}));

import { notifyWishlisters } from './auctions';

const listing = {
  sellerId: 'seller',
  startingBid: 1200,
  buyoutPrice: 5000,
  status: 'ACTIVE',
  cardId: 'moon',
  card: { displayTitle: 'Moon', wikiTitle: 'Moon' },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pushPublicKey.mockReturnValue('key');
  mocks.auction.findUnique.mockResolvedValue(listing);
  mocks.linkWishlistCards.mockResolvedValue(0);
});

describe('notifyWishlisters', () => {
  it('pushes the listing to players who want the card, never the seller', async () => {
    mocks.profileWishlist.findMany.mockResolvedValue([{ userId: 'a' }, { userId: 'b' }]);
    expect(await notifyWishlisters('auc1')).toBe(2);
    expect(mocks.profileWishlist.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { cardId: 'moon', notify: true, userId: { not: 'seller' } },
      }),
    );
    expect(mocks.sendWebPush).toHaveBeenCalledWith('a', {
      title: 'Moon is up for auction',
      body: "It's on your wishlist. Bids start at 1,200 WikiCoins.",
      url: '/auctions?lot=auc1',
      tag: 'wishlist:auc1',
    });
    expect(mocks.sendWebPush).toHaveBeenCalledTimes(2);
  });

  it('does nothing when push is not configured or the listing has closed', async () => {
    mocks.pushPublicKey.mockReturnValueOnce(null as unknown as string);
    expect(await notifyWishlisters('auc1')).toBe(0);
    mocks.auction.findUnique.mockResolvedValueOnce({ ...listing, status: 'SOLD' });
    expect(await notifyWishlisters('auc1')).toBe(0);
    expect(mocks.sendWebPush).not.toHaveBeenCalled();
  });

  it('links wishes added by title before the card existed, then alerts them', async () => {
    mocks.profileWishlist.findMany.mockResolvedValue([{ userId: 'a' }]);
    expect(await notifyWishlisters('auc1')).toBe(1);
    expect(mocks.linkWishlistCards).toHaveBeenCalledWith({ wikiTitle: 'Moon' });
    expect(mocks.linkWishlistCards.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.profileWishlist.findMany.mock.invocationCallOrder[0]!,
    );
  });

  it('does not ring again when the same card is relisted within the hour', async () => {
    pace.attempt.mockResolvedValueOnce({ allowed: false });
    expect(await notifyWishlisters('auction-1')).toBe(0);
    expect(pace.attempt).toHaveBeenCalledWith(expect.stringMatching(/:moon$/));
  });

  it('still alerts linked wishes when linking fails', async () => {
    mocks.linkWishlistCards.mockRejectedValueOnce(new Error('db down'));
    mocks.profileWishlist.findMany.mockResolvedValue([{ userId: 'a' }]);
    expect(await notifyWishlisters('auc1')).toBe(1);
  });
});
