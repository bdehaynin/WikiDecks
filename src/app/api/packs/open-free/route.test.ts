/**
 * Bot gating on the standard booster: the shared limiter (and its Turnstile
 * step-up) answers before any card is drawn or any booster is spent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  userId: vi.fn(),
  user: vi.fn(),
  guard: vi.fn(),
  open: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mock.userId }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mock.guard }));
vi.mock('@/lib/server/pack-opener', () => ({ openStandardBooster: mock.open }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mock.user }, $transaction: mock.transaction },
}));

import { POST } from './route';

function request(body: unknown = {}) {
  return new Request('https://example.test/api/packs/open-free', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.userId.mockResolvedValue('player');
  mock.user.mockResolvedValue({
    freeBoosters: 5,
    lastPackRefillAt: new Date(),
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
  });
});

describe('the very first pack', () => {
  it.each([
    [0, 'SUPER_RARE'],
    [1, undefined],
    [3, undefined],
  ])('after %i opened packs asks for a floor of %s', async (packsOpened, floor) => {
    mock.user.mockResolvedValue({
      freeBoosters: 5,
      lastPackRefillAt: new Date(),
      packsOpened,
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
    });
    mock.guard.mockResolvedValue({ allowed: true });
    mock.open.mockResolvedValue({ source: 'database', cards: [], variants: [] });
    expect((await POST(request())).status).toBe(503);
    expect(mock.open).toHaveBeenCalledWith(expect.any(String), floor);
  });
});

describe('POST /api/packs/open-free bot gating', () => {
  it.each([
    [428, 'TURNSTILE_REQUIRED'],
    [403, 'TURNSTILE_FAILED'],
    [429, 'PACK_RATE_LIMITED'],
    [503, 'TURNSTILE_UNAVAILABLE'],
  ] as const)('answers %i %s before drawing or spending', async (status, code) => {
    mock.guard.mockResolvedValue({ allowed: false, status, code, message: 'Check required.' });
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(expect.objectContaining({ code }));
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.transaction).not.toHaveBeenCalled();
  });

  it('passes the player, the single-use token and the client address to the guard', async () => {
    mock.guard.mockResolvedValue({
      allowed: false,
      status: 428,
      code: 'TURNSTILE_REQUIRED',
      message: 'Check required.',
    });
    await POST(request({ turnstileToken: 'token-1' }));
    expect(mock.guard).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'player', token: 'token-1' }),
    );
  });

  it('ignores a token that is not a string', async () => {
    mock.guard.mockResolvedValue({
      allowed: false,
      status: 428,
      code: 'TURNSTILE_REQUIRED',
      message: 'Check required.',
    });
    await POST(request({ turnstileToken: { forged: true } }));
    expect(mock.guard).toHaveBeenCalledWith(expect.objectContaining({ token: null }));
  });

  it('does not ask for a check when no booster is available', async () => {
    mock.user.mockResolvedValue({
      freeBoosters: 0,
      lastPackRefillAt: new Date(),
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
    });
    const response = await POST(request());
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual(expect.objectContaining({ code: 'NO_BOOSTERS' }));
    expect(mock.guard).not.toHaveBeenCalled();
  });
});
