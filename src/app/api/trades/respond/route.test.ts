/**
 * app/api/trades/respond/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the favorite lock on acceptance: a star added after the
 * proposal still blocks the swap at 400 (the lock applies at move time).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { respondTrade } from '@/lib/server/trades';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/trades', () => ({ respondTrade: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedRespond = vi.mocked(respondTrade);

function post(body: unknown): Request {
  return new Request('http://localhost/api/trades/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/trades/respond favorite lock', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ tradeId: 't-1', action: 'ACCEPT' }))).status).toBe(401);
  });

  it('refuses the swap at 400 when a copy was starred meanwhile', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedRespond.mockResolvedValue({ kind: 'favorited', userCardId: 'c-9' } as never);
    const res = await POST(post({ tradeId: 't-1', action: 'ACCEPT' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        code: 'FAVORITE_LOCKED',
        error: 'Favorited cards are locked and cannot be traded, sold, or discarded.',
        userCardId: 'c-9',
      }),
    );
  });

  it('keeps a battle-fielded copy from changing hands', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedRespond.mockResolvedValue({ kind: 'battle_locked', userCardId: 'c-9' } as never);
    const res = await POST(post({ tradeId: 't-1', action: 'ACCEPT' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(
      expect.objectContaining({ code: 'COPY_IN_BATTLE', userCardId: 'c-9' }),
    );
  });
});
