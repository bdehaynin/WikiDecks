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
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(async () => []),
    user: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
  },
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
  vi.mocked(prisma.$transaction).mockImplementation((async (run: (tx: typeof prisma) => unknown) =>
    run(prisma)) as never);
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    username: 'Original',
    usernameChangedAt: null,
  } as never);
});

describe('POST /api/user/profile/update', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ username: 'Ada' }))).status).toBe(401);
  });

  it('rejects bad shapes before touching the database', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ username: 'ab' }))).status).toBe(400);
    expect((await POST(post({ username: 'x'.repeat(25) }))).status).toBe(400);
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
      data: { username: 'Ada', usernameChangedAt: expect.any(Date) },
      select: { username: true },
    });
  });
  it('enforces the weekly cooldown server-side and makes an unchanged name idempotent', async () => {
    mockedUserId.mockResolvedValue('u-1');
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      username: 'Original',
      usernameChangedAt: new Date(),
    } as never);
    const response = await POST(post({ username: 'NewName' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'USERNAME_CHANGE_COOLDOWN',
      nextAllowedAt: expect.any(String),
    });
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect((await POST(post({ username: 'Original' }))).status).toBe(200);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });
  it('rejects impersonation names and @ before database writes', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ username: 'Support' }))).status).toBe(400);
    expect((await POST(post({ username: 'foo@bar' }))).status).toBe(400);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });
});
