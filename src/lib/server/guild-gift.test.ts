import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  memberFind: vi.fn(),
  memberUpdate: vi.fn(),
  copyFind: vi.fn(),
  copyCount: vi.fn(),
  copyUpdate: vi.fn(),
  auctionFind: vi.fn(),
  tradeCardFind: vi.fn(),
  wishFind: vi.fn(),
  wishDelete: vi.fn(),
  receiptFind: vi.fn(),
  receiptCreate: vi.fn(),
  messageCreate: vi.fn(),
  recordActivity: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mocks.transaction } }));
vi.mock('./battle-copy-lock', () => ({
  hasBattleLockedCopy: vi.fn(async () => false),
  lockUserCardRows: vi.fn(async () => undefined),
}));
vi.mock('./guild-activity', () => ({ recordGuildActivity: mocks.recordActivity }));
vi.mock('./guild-weekly', () => ({ weeklyGuildContributions: vi.fn(async () => []) }));

import { giftWishlistCard } from './guilds';

const tx = {
  guildMember: { findUnique: mocks.memberFind, update: mocks.memberUpdate },
  userCard: { findUnique: mocks.copyFind, count: mocks.copyCount, update: mocks.copyUpdate },
  auction: { findFirst: mocks.auctionFind },
  tradeCard: { findFirst: mocks.tradeCardFind },
  guildWishlist: { findFirst: mocks.wishFind, delete: mocks.wishDelete },
  guildGiftReceipt: { findUnique: mocks.receiptFind, create: mocks.receiptCreate },
  guildMessage: { create: mocks.messageCreate },
};

/** How many copies of the gifted card each of the two has. */
function copies(owned: Record<string, number>) {
  mocks.copyCount.mockImplementation(
    async ({ where }: { where: { userId: string } }) => owned[where.userId] ?? 0,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.transaction.mockImplementation((run) => run(tx));
  mocks.memberFind.mockImplementation(({ where }: { where: { userId: string } }) =>
    where.userId === 'giver'
      ? { guildId: 'guild' }
      : {
          guildId: 'guild',
          cardsReceivedToday: 0,
          lastGiftDay: null,
          user: { username: 'Rae' },
        },
  );
  mocks.copyFind.mockResolvedValue({
    id: 'copy',
    userId: 'giver',
    inAuction: false,
    isFavorite: false,
    user: { showcaseCards: [] },
    card: { id: 'card', displayTitle: 'Moon', rarity: 'RARE' },
  });
  mocks.auctionFind.mockResolvedValue(null);
  mocks.tradeCardFind.mockResolvedValue(null);
  copies({ giver: 2, receiver: 0 });
  mocks.wishFind.mockResolvedValue({ id: 'wish', userId: 'receiver' });
  mocks.receiptFind.mockResolvedValue(null);
  mocks.receiptCreate.mockResolvedValue({ id: 'receipt' });
});

describe('giftWishlistCard', () => {
  it('closes the fulfilled request so guildmates stop sending the same card', async () => {
    const result = await giftWishlistCard('giver', 'copy', Date.now(), 'wish');

    expect(result).toMatchObject({ kind: 'ok', receiverId: 'receiver', points: 300 });
    expect(mocks.copyUpdate).toHaveBeenCalledWith({
      where: { id: 'copy' },
      data: { userId: 'receiver', tags: [] },
    });
    expect(mocks.wishDelete).toHaveBeenCalledWith({ where: { id: 'wish' } });
  });

  it('scores nothing for a card the receiver already has', async () => {
    copies({ giver: 2, receiver: 1 });
    const result = await giftWishlistCard('giver', 'copy', Date.now(), 'wish');

    expect(result).toMatchObject({ kind: 'ok', points: 0 });
    expect(mocks.copyUpdate).toHaveBeenCalledOnce();
    expect(mocks.messageCreate.mock.calls[0]![0].data.content).toBe('Gave “Moon” to Rae.');
  });

  it('never gifts the copy on display in the profile', async () => {
    mocks.copyFind.mockResolvedValue({
      id: 'copy',
      userId: 'giver',
      inAuction: false,
      isFavorite: false,
      user: { showcaseCards: ['', 'copy'] },
      card: { id: 'card', displayTitle: 'Moon', rarity: 'RARE' },
    });

    await expect(giftWishlistCard('giver', 'copy', Date.now(), 'wish')).resolves.toEqual({
      kind: 'locked',
    });
    expect(mocks.copyUpdate).not.toHaveBeenCalled();
  });

  it('never gifts a favorite copy', async () => {
    mocks.copyFind.mockResolvedValue({
      id: 'copy',
      userId: 'giver',
      inAuction: false,
      isFavorite: true,
      card: { id: 'card', displayTitle: 'Moon', rarity: 'RARE' },
    });

    await expect(giftWishlistCard('giver', 'copy', Date.now(), 'wish')).resolves.toEqual({
      kind: 'locked',
    });
    expect(mocks.copyUpdate).not.toHaveBeenCalled();
    expect(mocks.wishDelete).not.toHaveBeenCalled();
  });
});
