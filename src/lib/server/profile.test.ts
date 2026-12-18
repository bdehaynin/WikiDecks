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
vi.mock('@/lib/server/catalogue-counts', () => ({ catalogueTotal: vi.fn(async () => 0) }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    duel: { count: vi.fn() },
    tacticalDuel: { count: vi.fn() },
    wikiBattle: { count: vi.fn() },
    auction: { count: vi.fn() },
    trade: { count: vi.fn() },
    userCard: { findMany: vi.fn(async () => []) },
  },
}));

describe('getPlayerProfile duel stats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('counts completed wiki battles and tactical duels alongside legacy duels for played/won totals', async () => {
    const { prisma } = await import('@/lib/prisma');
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
      showcaseSlots: [],
      showcaseSnapshots: [],
      showcaseGalleryNames: [],
      profilePublic: true,
      createdAt: new Date('2026-01-01'),
      lastSeenAt: null,
      showcaseCards: [],
      showcaseTheme: null,
      showcaseThemes: [],
      _count: { collection: 0, duelsWon: 2 },
    } as never);
    // Legacy Duel rows: 1 played. Tactical duels (the active battle system):
    // 3 completed, 1 of them a win - both models must add up together.
    vi.mocked(prisma.duel.count).mockResolvedValue(1);
    vi.mocked(prisma.tacticalDuel.count).mockImplementation(((args: unknown) => {
      const where = (args as { where?: { winnerId?: unknown } } | undefined)?.where;
      return Promise.resolve(where && 'winnerId' in where ? 1 : 3);
    }) as never);
    // Wiki battles (the 1v1 mode on /battle): 5 completed, 2 of them wins.
    vi.mocked(prisma.wikiBattle.count).mockImplementation(((args: unknown) => {
      const where = (args as { where?: { state?: unknown } } | undefined)?.where;
      return Promise.resolve(where && 'state' in where ? 2 : 5);
    }) as never);
    vi.mocked(prisma.auction.count).mockResolvedValue(0);
    vi.mocked(prisma.trade.count).mockResolvedValue(0);

    const { profile } = await getPlayerProfile('u-1');
    expect(profile?.stats.duelsPlayed).toBe(9);
    expect(profile?.stats.duelsWon).toBe(5);
  });
});
