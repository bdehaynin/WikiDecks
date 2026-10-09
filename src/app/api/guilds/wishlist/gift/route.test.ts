/**
 * app/api/guilds/wishlist/gift/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for wishlist gifting: auth, validation and engine outcome
 * mapping — including the daily-cap 429 and the spare-copy guard. The engine
 * is mocked: cap rolls and ownership checks live in `lib/server/guilds.ts`,
 * the 1/day rule in `lib/guilds.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { giftWishlistCard } from '@/lib/server/guilds';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/guilds', () => ({ giftWishlistCard: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedGift = vi.mocked(giftWishlistCard);

function post(body?: unknown): Request {
  return new Request('http://localhost/api/guilds/wishlist/gift', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/guilds/wishlist/gift', () => {
  it('requires sign-in and a fielded copy', async () => {
    expect((await POST(post({ userCardId: 'c-1' }))).status).toBe(401);

    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect(mockedGift).not.toHaveBeenCalled();
  });

  it('transfers the spare at 200 with rarity points', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedGift.mockResolvedValue({
      kind: 'ok',
      userCardId: 'c-1',
      cardId: 'card-9',
      displayTitle: 'Ada Lovelace',
      points: 12,
      receiverId: 'u-2',
    });
    const res = await POST(post({ userCardId: 'c-1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(
      expect.objectContaining({ cardId: 'card-9', points: 12, receiverId: 'u-2' }),
    );
  });

  it('enforces the daily cap at 429 with a retryable code', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedGift.mockResolvedValue({ kind: 'capped' });
    const res = await POST(post({ userCardId: 'c-1' }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'GIFT_CAP' }));
  });

  it('maps ownership, spare-copy and want mismatches', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedGift.mockResolvedValue({ kind: 'not_owned' });
    expect((await POST(post({ userCardId: 'c-9' }))).status).toBe(403);
    mockedGift.mockResolvedValue({ kind: 'not_duplicate' });
    expect((await POST(post({ userCardId: 'c-9' }))).status).toBe(400);
    mockedGift.mockResolvedValue({ kind: 'locked' });
    expect((await POST(post({ userCardId: 'c-9' }))).status).toBe(409);
    mockedGift.mockResolvedValue({ kind: 'not_wanted' });
    expect((await POST(post({ userCardId: 'c-9' }))).status).toBe(404);
    mockedGift.mockResolvedValue({ kind: 'self_gift' });
    expect((await POST(post({ userCardId: 'c-9' }))).status).toBe(400);
  });

  it('refuses favorited copies at 400 with the lock message', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedGift.mockResolvedValue({ kind: 'favorited' });
    const res = await POST(post({ userCardId: 'c-1' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        code: 'FAVORITE_LOCKED',
        error: 'Favorited cards are locked and cannot be traded, sold, or discarded.',
      }),
    );
  });
});
