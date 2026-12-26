import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countDistinctOwnedCards } from '../profile-completion';

describe('countDistinctOwnedCards', () => {
  it('counts distinct encyclopedia entries rather than duplicate copies', () => {
    expect(countDistinctOwnedCards(['card-a', 'card-a', 'card-b', 'card-c', 'card-c'])).toBe(3);
  });

  it('returns zero for an empty collection', () => {
    expect(countDistinctOwnedCards([])).toBe(0);
  });
});

vi.mock('server-only', () => ({}));
vi.mock('./collection-tools', () => ({
  collectionStats: vi.fn(async () => ({ total: 0, totalUnique: 0 })),
}));
vi.mock('./showcase', () => ({ resolveShowcase: vi.fn(() => ({})) }));
vi.mock('./battle-record', () => ({
  collectBattleTotals: vi.fn(async () => ({ played: 9, won: 5 })),
}));
vi.mock('@/lib/server/catalogue-counts', () => ({ catalogueTotal: vi.fn(async () => 0) }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    auction: { count: vi.fn() },
    trade: { count: vi.fn() },
    userCard: { findMany: vi.fn(async () => []) },
  },
}));

describe('getPlayerProfile duel stats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the same battle totals as the achievements and the Hall of Fame', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { collectBattleTotals } = await import('./battle-record');
    const { getPlayerProfile } = await import('./profile');

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-1',
      username: 'tester',
      profileTitle: null,
      avatar: null,
      avatarCardId: null,
      avatarFocalX: null,
      avatarFocalY: null,
      avatarCard: null,
      coverCardId: null,
      coverFocalY: 50,
      coverCard: null,
      pinnedBadges: [],
      showcaseSlots: [],
      showcaseSnapshots: [],
      showcaseGalleryNames: [],
      profilePublic: true,
      createdAt: new Date('2026-01-01'),
      lastSeenAt: null,
      showcaseCards: [],
      showcaseTheme: null,
      showcaseThemes: [],
      _count: { collection: 0, profileWishlist: 3 },
    } as never);
    vi.mocked(prisma.auction.count).mockResolvedValue(0);
    vi.mocked(prisma.trade.count).mockResolvedValue(0);

    const { profile } = await getPlayerProfile('u-1');
    expect(collectBattleTotals).toHaveBeenCalledWith('u-1');
    expect(profile?.stats.duelsPlayed).toBe(9);
    expect(profile?.stats.duelsWon).toBe(5);
    expect(profile?.wishlistCount).toBe(3);
  });
});
