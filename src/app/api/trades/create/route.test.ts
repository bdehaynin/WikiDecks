/**
 * app/api/trades/create/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the favorite lock on proposals: a starred copy on
 * either side is refused at 400 with the shared message.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { createTrade } from '@/lib/server/trades';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/trades', () => ({ createTrade: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCreate = vi.mocked(createTrade);

function post(body: unknown): Request {
  return new Request('http://localhost/api/trades/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const PROPOSAL = { receiverId: 'u-2', senderCardIds: ['c-1'], receiverCardIds: ['c-9'] };

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/trades/create favorite lock', () => {
  it('requires sign-in', async () => {
    expect((await POST(post(PROPOSAL))).status).toBe(401);
  });

  it('refuses favorited copies at 400 with the lock message', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCreate.mockResolvedValue({ kind: 'favorited', userCardId: 'c-1' } as never);
    const res = await POST(post(PROPOSAL));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        code: 'FAVORITE_LOCKED',
        error: 'Favorited cards are locked and cannot be traded, sold, or discarded.',
        userCardId: 'c-1',
      }),
    );
  });
});
