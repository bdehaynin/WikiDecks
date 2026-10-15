import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { card: { count: vi.fn() }, $executeRaw: vi.fn() },
}));

const mockedUser = vi.mocked(getCurrentUserId);
const mockedCount = vi.mocked(prisma.card.count);
const mockedInsert = vi.mocked(prisma.$executeRaw);

function post(body: unknown): Request {
  return new Request('http://localhost/api/wishlist/want/category', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/wishlist/want/category', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedUser.mockResolvedValue('u-1');
    mockedCount.mockResolvedValue(12);
    mockedInsert.mockResolvedValue(7);
  });

  it('requires authentication and validates the category without querying', async () => {
    mockedUser.mockResolvedValue(null);
    expect((await POST(post({ category: 'Science' }))).status).toBe(401);

    mockedUser.mockResolvedValue('u-1');
    expect((await POST(post({ category: '  ' }))).status).toBe(400);
    expect(mockedCount).not.toHaveBeenCalled();
  });

  it('inserts only missing cards in one idempotent SQL statement', async () => {
    const response = await POST(post({ category: "Science' OR TRUE --" }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ added: 7 });
    expect(mockedCount).toHaveBeenCalledWith({
      where: { primaryCategory: "Science' OR TRUE --" },
    });
    expect(mockedInsert).toHaveBeenCalledOnce();
    const call = mockedInsert.mock.calls[0];
    expect(call?.slice(1)).toEqual(['u-1', "Science' OR TRUE --", 'u-1']);
    expect(call?.[0]).toBeInstanceOf(Array);
  });

  it('returns not found when the category no longer has cards', async () => {
    mockedCount.mockResolvedValue(0);
    expect((await POST(post({ category: 'Unknown' }))).status).toBe(404);
    expect(mockedInsert).not.toHaveBeenCalled();
  });
});
