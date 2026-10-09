/**
 * app/api/user/profile/update/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for renames: auth, shape validation and the
 * case-insensitive uniqueness gate.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findFirst: vi.fn(), update: vi.fn() } },
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedClash = vi.mocked(prisma.user.findFirst);
const mockedUpdate = vi.mocked(prisma.user.update);

function post(body: unknown): Request {
  return new Request('http://localhost/api/user/profile/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/user/profile/update', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ username: 'Ada' }))).status).toBe(401);
  });

  it('rejects bad shapes before touching the database', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ username: 'ab' }))).status).toBe(400);
    expect((await POST(post({ username: 'x'.repeat(21) }))).status).toBe(400);
    expect((await POST(post({ username: 'Ada Lovelace' }))).status).toBe(400);
    expect(mockedClash).not.toHaveBeenCalled();
  });

  it('409s names another account holds (any casing)', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClash.mockResolvedValue({ id: 'u-2' } as never);
    const res = await POST(post({ username: 'Rival' }));
    expect(res.status).toBe(409);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('renames and returns the stored form', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedClash.mockResolvedValue(null);
    mockedUpdate.mockResolvedValue({ username: 'Ada' } as never);
    const res = await POST(post({ username: '  Ada ' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ username: 'Ada' });
    expect(mockedUpdate).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: { username: 'Ada' },
      select: { username: true },
    });
  });
});
