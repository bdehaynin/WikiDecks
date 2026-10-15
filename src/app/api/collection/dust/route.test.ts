/**
 * app/api/collection/dust/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for recycling: auth, validation and the lock mapping -
 * escrow locks stay 409, the favorite lock is a 400 with the shared
 * message (the star is an explicit protection, not a counterparty claim).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { dustUserCard } from '@/lib/server/dusting';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/dusting', () => ({ dustUserCard: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedDust = vi.mocked(dustUserCard);

function post(body: unknown): Request {
  return new Request('http://localhost/api/collection/dust', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/collection/dust', () => {
  it('requires sign-in and a copy id', async () => {
    expect((await POST(post({ userCardId: 'c-1' }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect(mockedDust).not.toHaveBeenCalled();
  });

  it('refuses favorited copies at 400 with the lock message', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedDust.mockResolvedValue({ kind: 'favorited' });
    const res = await POST(post({ userCardId: 'c-1' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        code: 'FAVORITE_LOCKED',
        error: 'Favorited cards are locked and cannot be traded, sold, or discarded.',
        userCardId: 'c-1',
      }),
    );
  });

  it('keeps escrow locks at 409', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedDust.mockResolvedValue({ kind: 'locked', reason: 'IN_AUCTION' });
    expect((await POST(post({ userCardId: 'c-1' }))).status).toBe(409);
  });

  it('does not recycle a card that is fielded in battle', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedDust.mockResolvedValue({ kind: 'locked', reason: 'IN_BATTLE' });
    const res = await POST(post({ userCardId: 'c-1' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'COPY_IN_BATTLE' }));
  });

  it('recycles unlocked copies', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedDust.mockResolvedValue({
      kind: 'ok',
      userCardId: 'c-1',
      coinsCredited: 1,
      coins: 101,
    });
    const res = await POST(post({ userCardId: 'c-1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(
      expect.objectContaining({ userCardId: 'c-1', coinsCredited: 1 }),
    );
  });
});
