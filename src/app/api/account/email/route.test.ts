/**
 * app/api/account/email/route.test.ts
 * ---------------------------------------------------------------------------
 * Correcting a mistyped address: only with the password, only while it is
 * unconfirmed, and never to an address that has an account.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { hashPassword } from '@/lib/auth/password';
import { prisma } from '@/lib/prisma';
import { POST } from './route';

const sendVerificationEmail = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/account-emails', () => ({ sendVerificationEmail }));
const me = vi.hoisted(() => ({ id: 'u-1' as string | null }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => me.id }));
const attempt = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/shared-rate-limit', () => ({ emailChangeLimiter: { attempt } }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: vi.fn(), updateMany: vi.fn() } },
}));

const find = vi.mocked(prisma.user.findUnique);
const update = vi.mocked(prisma.user.updateMany);
const PASSWORD = 'a-long-enough-password';
const passwordHash = await hashPassword(PASSWORD);

function account(overrides: Record<string, unknown> = {}) {
  const mine = {
    id: 'u-1',
    username: 'Ada',
    email: 'ada@gmial.com',
    emailVerifiedAt: null,
    passwordHash,
    ...overrides,
  };
  find.mockImplementation((async ({ where }: { where: { id?: string; email?: string } }) =>
    where.id ? mine : where.email === 'taken@example.com' ? { id: 'u-2' } : null) as never);
}

function change(email: unknown, password: unknown = PASSWORD) {
  return POST(
    new Request('http://localhost/api/account/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  me.id = 'u-1';
  account();
  attempt.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  update.mockResolvedValue({ count: 1 });
  sendVerificationEmail.mockResolvedValue({ sent: true });
});

describe('POST /api/account/email', () => {
  it('saves the right address and sends it the confirmation link', async () => {
    const response = await change(' Ada@Gmail.com ');
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ok: true,
      email: 'ada@gmail.com',
      sent: true,
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u-1', emailVerifiedAt: null },
      data: { email: 'ada@gmail.com' },
    });
    expect(sendVerificationEmail.mock.calls[0]![0]).toMatchObject({
      id: 'u-1',
      email: 'ada@gmail.com',
    });
  });

  it.each([
    ['a wrong password', () => change('ada@gmail.com', 'not-it'), 403],
    ['no password', () => change('ada@gmail.com', null), 403],
    ['something that is no address', () => change('ada'), 400],
    ['an address that has an account', () => change('taken@example.com'), 409],
  ])('refuses %s', async (_what, send, status) => {
    expect((await send()).status).toBe(status);
    expect(update).not.toHaveBeenCalled();
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('never changes a confirmed address, even one confirmed a moment ago', async () => {
    update.mockResolvedValue({ count: 0 });
    expect((await change('ada@gmail.com')).status).toBe(409);
    account({ emailVerifiedAt: new Date() });
    update.mockClear();
    expect((await change('ada@gmail.com')).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('says the address is taken when someone signs up with it in between', async () => {
    update.mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    expect((await change('ada@gmail.com')).status).toBe(409);
  });

  it('stops after too many tries, before looking at the password', async () => {
    attempt.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    expect((await change('ada@gmail.com')).status).toBe(429);
    expect(find).not.toHaveBeenCalled();
  });
});
