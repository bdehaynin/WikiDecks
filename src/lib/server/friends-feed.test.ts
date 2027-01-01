import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  friendship: { findMany: vi.fn(), findFirst: vi.fn() },
  packPurchaseCard: { findMany: vi.fn(), findUnique: vi.fn() },
  playerActivity: { findMany: vi.fn(async () => []) },
  userAchievement: { findMany: vi.fn(async () => []) },
  user: { findMany: vi.fn() },
  feedCheer: {
    groupBy: vi.fn(async () => []),
    findMany: vi.fn(async () => []),
    create: vi.fn(),
    count: vi.fn(async () => 1),
  },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { cheerFeedEvent, friendsFeed } from './friends-feed';

const now = Date.parse('2027-01-05T12:00:00Z');
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000);

beforeEach(() => {
  vi.clearAllMocks();
  db.friendship.findMany.mockResolvedValue([{ requesterId: 'me', addresseeId: 'ada' }]);
  db.friendship.findFirst.mockResolvedValue({ id: 'f1' });
  db.user.findMany.mockResolvedValue([
    { id: 'me', username: 'me' },
    { id: 'ada', username: 'Ada' },
  ]);
});

describe('friends feed', () => {
  it('shows big pulls from free packs beside those from bought ones, newest first', async () => {
    db.packPurchaseCard.findMany.mockResolvedValue([
      {
        id: 'bought1',
        card: { id: 'c1', displayTitle: 'Moon', rarity: 'LEGENDARY' },
        purchase: { userId: 'me', createdAt: hoursAgo(5) },
      },
    ]);
    db.$queryRaw.mockResolvedValue([
      {
        id: 'copy1',
        userId: 'ada',
        at: hoursAgo(2),
        cardId: 'c2',
        displayTitle: 'Mars',
        rarity: 'ULTRA_RARE',
      },
    ]);
    const items = await friendsFeed('me', now);
    expect(items.map((item) => [item.key, item.username, item.subject])).toEqual([
      ['pull:copy1', 'Ada', 'Mars'],
      ['pull:bought1', 'me', 'Moon'],
    ]);
  });

  it('takes a bravo for a pull from a free pack', async () => {
    db.packPurchaseCard.findUnique.mockResolvedValue(null);
    db.$queryRaw.mockResolvedValue([{ ownerId: 'ada', at: hoursAgo(2) }]);
    await expect(cheerFeedEvent('me', 'pull:copy1', now)).resolves.toMatchObject({ cheers: 1 });
    expect(db.feedCheer.create).toHaveBeenCalledWith({
      data: { userId: 'me', ownerId: 'ada', eventKey: 'pull:copy1' },
    });
  });

  it('refuses a bravo for a copy that did not come out of a pack', async () => {
    db.packPurchaseCard.findUnique.mockResolvedValue(null);
    db.$queryRaw.mockResolvedValue([]);
    await expect(cheerFeedEvent('me', 'pull:traded', now)).rejects.toMatchObject({ status: 404 });
  });
});
