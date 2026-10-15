import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  executeRaw: vi.fn(),
  verify: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.queryRaw, $executeRaw: mocks.executeRaw },
}));
vi.mock('@/lib/turnstile', () => ({ verifyTurnstileToken: mocks.verify }));
vi.mock('server-only', () => ({}));

import { guardPackAction } from './pack-action-guard';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('CLOUDFLARE_TURNSTILE_SECRET_KEY', 'secret');
  mocks.executeRaw.mockResolvedValue(1);
  mocks.verify.mockResolvedValue({ ok: true });
});

describe('guardPackAction', () => {
  it('allows ordinary pack opens without a Turnstile call', async () => {
    mocks.queryRaw.mockResolvedValue([{ requestCount: 5, verifiedUntil: null }]);

    await expect(guardPackAction({ userId: 'user-1' })).resolves.toEqual({ allowed: true });
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('asks for a step-up challenge only after the burst threshold', async () => {
    mocks.queryRaw.mockResolvedValue([{ requestCount: 6, isVerified: false }]);

    await expect(guardPackAction({ userId: 'user-1' })).resolves.toMatchObject({
      allowed: false,
      status: 428,
      code: 'TURNSTILE_REQUIRED',
    });
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('grants the verified grace window after a valid step-up token', async () => {
    mocks.queryRaw.mockResolvedValue([{ requestCount: 7, isVerified: false }]);

    await expect(
      guardPackAction({ userId: 'user-1', token: 'valid-token', ip: '203.0.113.2' }),
    ).resolves.toEqual({ allowed: true });
    expect(mocks.verify).toHaveBeenCalledWith('valid-token', '203.0.113.2', {
      expectedAction: 'pack_open',
    });
    expect(mocks.executeRaw).toHaveBeenCalledOnce();
  });

  it('stops actions above the hard request limit', async () => {
    mocks.queryRaw.mockResolvedValue([{ requestCount: 61, isVerified: false }]);

    await expect(
      guardPackAction({ userId: 'user-1', token: 'valid-token' }),
    ).resolves.toMatchObject({
      allowed: false,
      status: 429,
      code: 'PACK_RATE_LIMITED',
    });
    expect(mocks.verify).not.toHaveBeenCalled();
  });

  it('rejects a failed step-up token without granting grace', async () => {
    mocks.queryRaw.mockResolvedValue([{ requestCount: 6, isVerified: false }]);
    mocks.verify.mockResolvedValue({ ok: false, reason: 'failed' });

    await expect(
      guardPackAction({ userId: 'user-1', token: 'invalid-token' }),
    ).resolves.toMatchObject({
      allowed: false,
      status: 403,
      code: 'TURNSTILE_FAILED',
    });
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });

  it('honors the short verified grace across subsequent openings', async () => {
    mocks.queryRaw.mockResolvedValue([{ requestCount: 7, isVerified: true }]);

    await expect(guardPackAction({ userId: 'user-1' })).resolves.toEqual({ allowed: true });
    expect(mocks.verify).not.toHaveBeenCalled();
  });
});
