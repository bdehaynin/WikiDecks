import { beforeEach, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn() } }));

const read = () =>
  GET(new Request('http://localhost/x'), { params: Promise.resolve({ id: 'a-1' }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u-me');
});

it('requires sign-in', async () => {
  vi.mocked(getCurrentUserId).mockResolvedValue(null);
  expect((await read()).status).toBe(401);
  expect(prisma.$queryRaw).not.toHaveBeenCalled();
});

it('answers 404 for a lot that does not exist', async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValue([]);
  expect((await read()).status).toBe(404);
});

it('tells the viewer where the lot stands', async () => {
  vi.mocked(prisma.$queryRaw).mockResolvedValue([
    {
      status: 'ACTIVE',
      currentBid: 200,
      highestBidderId: 'u-rival',
      leaderName: 'Rival',
      expiresAt: new Date('2026-12-31T10:00:00.000Z'),
      bidsCount: 3,
      hasBid: true,
      myMaxBid: null,
    },
  ]);
  expect(await (await read()).json()).toEqual({
    lot: {
      id: 'a-1',
      status: 'ACTIVE',
      currentBid: 200,
      highestBidderId: 'u-rival',
      highestBidder: { id: 'u-rival', username: 'Rival' },
      expiresAt: '2026-12-31T10:00:00.000Z',
      bidsCount: 3,
      isHighestBidder: false,
      hasBid: true,
      myMaxBid: null,
    },
  });
});
