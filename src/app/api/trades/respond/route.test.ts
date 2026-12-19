/**
 * app/api/trades/respond/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for responding to a trade: auth and the battle-lock conflict.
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

  it('reports an expired offer', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedRespond.mockResolvedValue({ kind: 'expired' } as never);
    const res = await POST(post({ tradeId: 't-1', action: 'ACCEPT' }));
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'EXPIRED' }));
  });
});
