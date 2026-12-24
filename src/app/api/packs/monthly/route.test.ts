/**
 * Bot gating on monthly boosters: the shared limiter (and its Turnstile
 * step-up) answers before any article is resolved or any coin is spent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getMonthlyEditions } from '@/lib/packs/monthly';

const mock = vi.hoisted(() => ({
  userId: vi.fn(),
  guard: vi.fn(),
  titles: vi.fn(),
  resolve: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mock.userId }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mock.guard }));
vi.mock('@/lib/server/monthly-pack-source', () => ({ getMonthlyPackTitles: mock.titles }));
vi.mock('@/lib/server/wiki-card-resolver', () => ({ getOrCreateWikiCards: mock.resolve }));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mock.transaction } }));

import { POST } from './route';

function request(body: unknown) {
  return new Request('https://example.test/api/packs/monthly', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const month = getMonthlyEditions()[0]!.month;

beforeEach(() => {
  vi.clearAllMocks();
  mock.userId.mockResolvedValue('player');
});

describe('POST /api/packs/monthly bot gating', () => {
  it.each([
    [428, 'TURNSTILE_REQUIRED'],
    [403, 'TURNSTILE_FAILED'],
    [429, 'PACK_RATE_LIMITED'],
  ] as const)('answers %i %s before resolving cards or spending', async (status, code) => {
    mock.guard.mockResolvedValue({ allowed: false, status, code, message: 'Check required.' });
    const response = await POST(request({ month, turnstileToken: 'token-1' }));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(expect.objectContaining({ code }));
    expect(mock.guard).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'player', token: 'token-1' }),
    );
    expect(mock.titles).not.toHaveBeenCalled();
    expect(mock.resolve).not.toHaveBeenCalled();
    expect(mock.transaction).not.toHaveBeenCalled();
  });

  it('rejects bad editions and signed-out players before the guard', async () => {
    expect((await POST(request({ month: 'soon' }))).status).toBe(400);
    mock.userId.mockResolvedValue(null);
    expect((await POST(request({ month }))).status).toBe(401);
    expect(mock.guard).not.toHaveBeenCalled();
  });
});

describe('POST /api/packs/monthly in a crowd', () => {
  it('prepares five packs at a time and turns the others away uncharged', async () => {
    mock.guard.mockResolvedValue({ allowed: true });
    let release = (_titles: string[]) => {};
    mock.titles.mockReturnValue(
      new Promise<string[]>((resolve) => {
        release = resolve;
      }),
    );
    const first = Array.from({ length: 5 }, () => POST(request({ month })));
    const sixth = await POST(request({ month }));
    expect(sixth.status).toBe(503);
    expect(await sixth.json()).toMatchObject({ code: 'MONTHLY_BUSY' });
    release([]);
    expect((await Promise.all(first)).map((response) => response.status)).toEqual([
      409, 409, 409, 409, 409,
    ]);
    // A free place again once they are done.
    expect((await POST(request({ month }))).status).toBe(409);
    expect(mock.transaction).not.toHaveBeenCalled();
  });
});
