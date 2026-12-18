import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  claimToken: vi.fn(),
  verifyUser: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    authToken: { findUnique: mocks.findUnique, updateMany: mocks.claimToken },
    user: { updateMany: mocks.verifyUser },
  },
}));
vi.mock('@/lib/server/shared-rate-limit', () => ({
  authTokenIpLimiter: { attempt: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
}));

import { POST } from './route';

const TOKEN = 'b'.repeat(43);
const FUTURE = new Date(Date.now() + 60 * 60 * 1000);

function post(token: unknown = TOKEN) {
  return POST(
    new Request('https://wiki-decks.com/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  );
}

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'token-1',
    userId: 'user-1',
    email: 'player@example.com',
    purpose: 'VERIFY_EMAIL',
    usedAt: null,
    expiresAt: FUTURE,
    user: { email: 'player@example.com', emailVerifiedAt: null },
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.claimToken.mockResolvedValue({ count: 1 });
  mocks.verifyUser.mockResolvedValue({ count: 1 });
});

describe('POST /api/auth/verify-email', () => {
  it('confirms the address with a fresh link', async () => {
    mocks.findUnique.mockResolvedValue(tokenRow());

    const response = await post();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, email: 'player@example.com' });
    expect(mocks.verifyUser).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'user-1', emailVerifiedAt: null } }),
    );
  });

  it('still reads as confirmed when a mail scanner spent the link first', async () => {
    mocks.findUnique.mockResolvedValue(
      tokenRow({
        usedAt: new Date(),
        user: { email: 'player@example.com', emailVerifiedAt: new Date() },
      }),
    );

    const response = await post();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, email: 'player@example.com' });
    expect(mocks.verifyUser).not.toHaveBeenCalled();
  });

  it('rejects a spent link when the address was never confirmed', async () => {
    // A link voided by a newer one is marked used without confirming anything.
    mocks.findUnique.mockResolvedValue(tokenRow({ usedAt: new Date() }));

    const response = await post();

    expect(response.status).toBe(400);
    expect(mocks.verifyUser).not.toHaveBeenCalled();
  });

  it('rejects a spent link after the account changed its address', async () => {
    mocks.findUnique.mockResolvedValue(
      tokenRow({
        usedAt: new Date(),
        user: { email: 'new@example.com', emailVerifiedAt: new Date() },
      }),
    );

    expect((await post()).status).toBe(400);
  });

  it('rejects an unknown or malformed token', async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect((await post()).status).toBe(400);
    expect((await post('short')).status).toBe(400);
  });
});
