/**
 * app/api/trades/respond/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for responding to a trade: auth and the battle-lock conflict.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { pushTradeAnswer } from '@/lib/server/friend-push';
import { respondTrade } from '@/lib/server/trades';
import { POST } from './route';

vi.mock('@/lib/server/friend-push', () => ({ pushTradeAnswer: vi.fn() }));
vi.mock('@/lib/server/note-played', () => ({ notePlayed: vi.fn() }));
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

describe('POST /api/trades/respond', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ tradeId: 't-1', action: 'ACCEPT' }))).status).toBe(401);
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

  it('says plainly when a favorite blocks the accept', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedRespond.mockResolvedValue({
      kind: 'favorite',
      userCardId: 'c-1',
      side: 'RECEIVER',
    } as never);
    const res = await POST(post({ tradeId: 't-1', action: 'ACCEPT' }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe('FAVORITE');
    expect(body.error).toMatch(/remove it from your favorites/i);
  });

  it('tells the player who made the offer about a yes or a no, not about their own cancel', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedRespond.mockResolvedValue({ kind: 'ok', tradeId: 't-1' } as never);
    await POST(post({ tradeId: 't-1', action: 'CANCEL' }));
    expect(pushTradeAnswer).not.toHaveBeenCalled();
    await POST(post({ tradeId: 't-1', action: 'ACCEPT' }));
    await POST(post({ tradeId: 't-1', action: 'REJECT' }));
    expect(pushTradeAnswer).toHaveBeenCalledTimes(2);
  });
});
