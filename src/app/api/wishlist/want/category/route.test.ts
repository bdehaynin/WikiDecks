import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $executeRaw: vi.fn() },
}));

const mockedUser = vi.mocked(getCurrentUserId);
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
    mockedInsert.mockResolvedValue(7);
  });

  it('requires authentication and validates the category without querying', async () => {
    mockedUser.mockResolvedValue(null);
    expect((await POST(post({ category: 'Science' }))).status).toBe(401);

    mockedUser.mockResolvedValue('u-1');
    expect((await POST(post({ category: '  ' }))).status).toBe(400);
    expect((await POST(post({ category: 'Science' }))).status).toBe(400);
    expect(mockedInsert).not.toHaveBeenCalled();
  });

  it('inserts all unowned set articles, including unmaterialized cards, idempotently', async () => {
    const response = await POST(post({ category: 'Pantheons of the World' }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ added: 7 });
    expect(mockedInsert).toHaveBeenCalledOnce();
    const call = mockedInsert.mock.calls[0];
    expect(call?.slice(1)).toEqual(['u-1', 'Pantheons of the World', 'u-1']);
    expect(call?.[0]).toBeInstanceOf(Array);
    expect(String(call?.[0])).toContain('collection_set_members');
    expect(String(call?.[0])).toContain('cards');
    expect(String(call?.[0])).toContain('LEFT JOIN cards');
    expect(String(call?.[0])).toContain('"wikiTitle"');
    // Bulk adds start with alerts off, so a big set cannot flood push.
    expect(String(call?.[0])).toMatch(/NOW\(\), FALSE/);
  });
});
