import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findMany: vi.fn() },
    profileWishlist: { createMany: vi.fn() },
  },
}));

const mockedUser = vi.mocked(getCurrentUserId);
const mockedFindMany = vi.mocked(prisma.card.findMany);
const mockedCreateMany = vi.mocked(prisma.profileWishlist.createMany);

function post(body: unknown): Request {
  return new Request('http://localhost/api/wishlist/want/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/wishlist/want/bulk', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUser.mockResolvedValue(null);
  });

  it('requires a signed-in user and a non-empty bounded id list', async () => {
    expect((await POST(post({ cardIds: ['c-1'] }))).status).toBe(401);
    mockedUser.mockResolvedValue('u-1');
    expect((await POST(post({ cardIds: [] }))).status).toBe(400);
    expect(mockedFindMany).not.toHaveBeenCalled();
  });

  it('deduplicates ids, validates catalogue records and inserts idempotently', async () => {
    mockedUser.mockResolvedValue('u-1');
    mockedFindMany.mockResolvedValue([
      { id: 'c-1', wikiTitle: 'Ada Lovelace' },
      { id: 'c-2', wikiTitle: 'Alan Turing' },
    ] as never);
    mockedCreateMany.mockResolvedValue({ count: 1 } as never);

    const response = await POST(post({ cardIds: ['c-1', ' c-1 ', 'c-2'] }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ added: 1 });
    expect(mockedFindMany).toHaveBeenCalledWith({
      where: { id: { in: ['c-1', 'c-2'] } },
      select: { id: true, wikiTitle: true },
    });
    expect(mockedCreateMany).toHaveBeenCalledWith({
      data: [
        { userId: 'u-1', cardId: 'c-1', wikiTitle: 'Ada Lovelace', notify: false },
        { userId: 'u-1', cardId: 'c-2', wikiTitle: 'Alan Turing', notify: false },
      ],
      skipDuplicates: true,
    });
  });
});
