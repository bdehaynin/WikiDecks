/**
 * app/api/packs/boosters/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the stockpile read: the reconciled count, and the
 * anchor-on-read repair that keeps legacy rows (null or unusable stamps)
 * accruing instead of resetting the timer on every reload.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() } },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedFind = vi.mocked(prisma.user.findUnique);
const mockedUpdate = vi.mocked(prisma.user.update);
const mockedUpdateMany = vi.mocked(prisma.user.updateMany);

const T0 = new Date('2026-10-12T12:00:00.000Z').getTime();

function holder(overrides: Record<string, unknown> = {}) {
  return {
    freeBoosters: 0,
    lastPackRefillAt: null,
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
    packsOpened: 3,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  mockedUserId.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/packs/boosters', () => {
  it('requires sign-in', async () => {
    expect((await GET()).status).toBe(401);
    expect(mockedFind).not.toHaveBeenCalled();
  });

  it('stocks a legacy null-stamp row to 10/10 and persists it with its anchor', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedFind.mockResolvedValue(holder({ freeBoosters: 0, lastPackRefillAt: null }) as never);
    mockedUpdateMany.mockResolvedValue({ count: 1 } as never);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { boosters: number; cap: number };
    expect(body.boosters).toBe(10);
    expect(body.cap).toBe(10);
    // Count and anchor are persisted together, only while the stamp is still null.
    expect(mockedUpdateMany).toHaveBeenCalledWith({
      where: { id: 'u-1', lastPackRefillAt: null },
      data: { freeBoosters: 10, lastPackRefillAt: new Date(T0) },
    });
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('anchors an unusable future stamp without touching the count', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedFind.mockResolvedValue(
      holder({ freeBoosters: 3, lastPackRefillAt: new Date(T0 + 60 * 60_000) }) as never,
    );
    mockedUpdate.mockResolvedValue({} as never);
    const res = await GET();
    const body = (await res.json()) as { boosters: number };
    expect(body.boosters).toBe(3);
    expect(mockedUpdate).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { lastPackRefillAt: new Date(T0) },
    });
  });

  it('accrues from the persisted anchor on later reads without rewriting it', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedFind.mockResolvedValue(
      holder({ freeBoosters: 0, lastPackRefillAt: new Date(T0 - 25 * 60_000) }) as never,
    );
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { boosters: number };
    expect(body.boosters).toBe(2);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it.each([
    [{ packsOpened: 0 }, 3],
    [{ packsOpened: 2 }, 1],
    [{ packsOpened: 3 }, 0],
    [{ packsOpened: 0, subscriptionTier: 'PRO' }, 0],
  ])('tells how many packs are left before the others appear: %o', async (row, left) => {
    mockedUserId.mockResolvedValue('u-1');
    mockedFind.mockResolvedValue(holder({ ...row, lastPackRefillAt: new Date(T0) }) as never);
    const body = (await (await GET()).json()) as { packsToUnlock: number };
    expect(body.packsToUnlock).toBe(left);
  });

  it('reads through even when the anchor repair fails', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedFind.mockResolvedValue(holder() as never);
    mockedUpdateMany.mockRejectedValue(new Error('db down'));
    const res = await GET();
    expect(res.status).toBe(200);
  });
});
