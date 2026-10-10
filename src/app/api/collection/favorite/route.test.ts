/**
 * app/api/collection/favorite/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the star toggle: auth, validation and persistence in
 * both directions. Starring is what arms the favorite lock, so the write
 * must actually land - these tests pin the round-trip.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { userCard: { updateMany: vi.fn() } } }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedUpdate = vi.mocked(prisma.userCard.updateMany);

function post(body: unknown): Request {
  return new Request('http://localhost/api/collection/favorite', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/collection/favorite', () => {
  it('requires sign-in and a boolean flag', async () => {
    expect((await POST(post({ userCardId: 'c-1', isFavorite: true }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ userCardId: 'c-1' }))).status).toBe(400);
    expect((await POST(post({ userCardId: 'c-1', isFavorite: 'yes' }))).status).toBe(400);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('stars an owned copy (lock on)', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ count: 1 } as never);
    const res = await POST(post({ userCardId: 'c-1', isFavorite: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userCardId: 'c-1', isFavorite: true });
    expect(mockedUpdate).toHaveBeenCalledWith({
      where: { id: 'c-1', userId: 'u-1' },
      data: { isFavorite: true },
    });
  });

  it('unstars an owned copy (lock off)', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ count: 1 } as never);
    const res = await POST(post({ userCardId: 'c-1', isFavorite: false }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userCardId: 'c-1', isFavorite: false });
  });

  it('404s copies the caller does not hold', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedUpdate.mockResolvedValue({ count: 0 } as never);
    expect((await POST(post({ userCardId: 'ghost', isFavorite: true }))).status).toBe(404);
  });
});
