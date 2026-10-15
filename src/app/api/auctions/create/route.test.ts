/**
 * app/api/auctions/create/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the favorite lock on listings: a starred copy is
 * refused at 400 with the shared message, before escrow or cap checks.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { createAuction } from '@/lib/auctions/engine';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/auctions/engine', () => ({ createAuction: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCreate = vi.mocked(createAuction);

function post(body: unknown): Request {
  return new Request('http://localhost/api/auctions/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const LISTING = { userCardId: 'c-1', startingBid: 100, durationHours: 72 };

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/auctions/create favorite lock', () => {
  it('requires sign-in', async () => {
    expect((await POST(post(LISTING))).status).toBe(401);
  });

  it('refuses favorited copies at 400 with the lock message', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCreate.mockResolvedValue({ kind: 'favorited' } as never);
    const res = await POST(post(LISTING));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        code: 'FAVORITE_LOCKED',
        error: 'Favorited cards are locked and cannot be traded, sold, or discarded.',
        userCardId: 'c-1',
      }),
    );
  });

  it('returns a specific conflict when a copy is fielded in battle', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCreate.mockResolvedValue({ kind: 'battle_locked' } as never);
    const res = await POST(post(LISTING));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(
      expect.objectContaining({ code: 'COPY_IN_BATTLE', userCardId: 'c-1' }),
    );
  });
});
