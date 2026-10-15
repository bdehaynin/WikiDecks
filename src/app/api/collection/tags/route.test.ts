import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { userCard: { findFirst: vi.fn(), updateMany: vi.fn() } },
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('viewer');
});

describe('GET collection copy tags', () => {
  it('reads only the caller-owned exact copy and transfers only its tags', async () => {
    vi.mocked(prisma.userCard.findFirst).mockResolvedValue({
      id: 'copy-1',
      tags: ['Keep'],
    } as never);
    const response = await GET(
      new Request('https://example.test/api/collection/tags?userCardId=copy-1'),
    );
    expect(await response.json()).toEqual({ userCardId: 'copy-1', tags: ['Keep'] });
    expect(prisma.userCard.findFirst).toHaveBeenCalledWith({
      where: { id: 'copy-1', userId: 'viewer' },
      select: { id: true, tags: true },
    });
  });

  it('does not reveal tags for missing or another player’s copy', async () => {
    vi.mocked(prisma.userCard.findFirst).mockResolvedValue(null);
    expect(
      (await GET(new Request('https://example.test/api/collection/tags?userCardId=other-copy')))
        .status,
    ).toBe(404);
  });

  it('requires authentication before reading a copy', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect(
      (await GET(new Request('https://example.test/api/collection/tags?userCardId=copy-1'))).status,
    ).toBe(401);
    expect(prisma.userCard.findFirst).not.toHaveBeenCalled();
  });

  it('rejects missing and overlong copy identifiers without a database query', async () => {
    expect((await GET(new Request('https://example.test/api/collection/tags'))).status).toBe(400);
    expect(
      (
        await GET(
          new Request(`https://example.test/api/collection/tags?userCardId=${'a'.repeat(201)}`),
        )
      ).status,
    ).toBe(400);
    expect(prisma.userCard.findFirst).not.toHaveBeenCalled();
  });
});
