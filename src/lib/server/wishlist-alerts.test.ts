import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auction: { findUnique: vi.fn() },
  profileWishlist: { findMany: vi.fn() },
  sendWebPush: vi.fn(),
  pushPublicKey: vi.fn(() => 'key'),
}));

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
  userCard: { cardId: 'moon', card: { displayTitle: 'Moon' } },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pushPublicKey.mockReturnValue('key');
  mocks.auction.findUnique.mockResolvedValue(listing);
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
      title: 'On your wishlist: Moon is up for auction',
      body: 'Bids start at 1,200 WikiCoins, or buy it now for 5,000.',
      url: '/auctions',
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
});
