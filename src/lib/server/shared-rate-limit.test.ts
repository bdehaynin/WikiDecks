import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ queryRaw: vi.fn(), executeRaw: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.queryRaw, $executeRaw: mocks.executeRaw },
}));

import {
  postgresRateLimitStore,
  SharedRateLimiter,
  type RateLimitStore,
} from './shared-rate-limit';

beforeEach(() => vi.clearAllMocks());

describe('postgresRateLimitStore', () => {
  it('allows and records while under the limit', async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ hits: 2, oldest: new Date(0) }]);
    const decision = await postgresRateLimitStore.hit('b', 3, 60_000, new Date(10_000));
    expect(decision).toEqual({ allowed: true, retryAfterSeconds: 0 });
    const sql = (mocks.queryRaw.mock.calls[0]![0] as TemplateStringsArray).join('?');
    expect(sql).toContain('INSERT INTO "rate_limit_hits"');
    expect(sql).toContain('WHERE hits < ?');
  });

  it('denies at the limit with the wait until the oldest hit expires', async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ hits: 3, oldest: new Date(5_000) }]);
    const decision = await postgresRateLimitStore.hit('b', 3, 60_000, new Date(20_000));
    expect(decision).toEqual({ allowed: false, retryAfterSeconds: 45 });
  });
});

describe('SharedRateLimiter', () => {
  const store = (allowed: boolean): RateLimitStore => ({
    hit: vi.fn().mockResolvedValue({ allowed, retryAfterSeconds: allowed ? 0 : 30 }),
    clear: vi.fn().mockResolvedValue(undefined),
  });

  it('denies when another instance has used the shared budget', async () => {
    const shared = store(false);
    const limiter = new SharedRateLimiter('t', 5, 60_000, shared);
    expect(await limiter.attempt('k', 0)).toEqual({ allowed: false, retryAfterSeconds: 30 });
  });

  it('hashes the key so emails and IPs never reach the table', async () => {
    const shared = store(true);
    await new SharedRateLimiter('login-email', 5, 60_000, shared).attempt('email:a@b.co', 0);
    const bucket = vi.mocked(shared.hit).mock.calls[0]![0];
    expect(bucket).toMatch(/^[0-9a-f]{64}$/);
    expect(bucket).not.toContain('a@b.co');
  });

  it('forgets a key once cleared', async () => {
    const shared = store(true);
    const limiter = new SharedRateLimiter('clear', 1, 60_000, shared);
    expect((await limiter.attempt('k')).allowed).toBe(true);
    expect((await limiter.attempt('k')).allowed).toBe(false);
    await limiter.clear('k');
    expect(shared.clear).toHaveBeenCalledTimes(1);
    expect((await limiter.attempt('k')).allowed).toBe(true);
  });

  it('stops at the per-instance limit without asking the store', async () => {
    const shared = store(true);
    const limiter = new SharedRateLimiter('t', 1, 60_000, shared);
    await limiter.attempt('k', 0);
    expect((await limiter.attempt('k', 1)).allowed).toBe(false);
    expect(shared.hit).toHaveBeenCalledOnce();
  });

  it('fails open to the per-instance limit when the store errors', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken: RateLimitStore = {
      hit: vi.fn().mockRejectedValue(new Error('db down')),
      clear: vi.fn(),
    };
    const limiter = new SharedRateLimiter('t', 2, 60_000, broken);
    expect((await limiter.attempt('k', 0)).allowed).toBe(true);
    expect((await limiter.attempt('k', 1)).allowed).toBe(true);
    expect((await limiter.attempt('k', 2)).allowed).toBe(false);
    log.mockRestore();
  });
});
