/**
 * app/api/guilds/wishlist/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the wishlist showcase: auth, validation and engine
 * outcome mapping. The engine is mocked - the one-want-per-member upsert
 * lives in `lib/server/guilds.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { setWishlist } from '@/lib/server/guilds';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/guilds', () => ({ setWishlist: vi.fn() }));
vi.mock('@/lib/server/guild-hub', () => ({
  GuildActionError: class extends Error {},
  manageGuild: vi.fn(),
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedSet = vi.mocked(setWishlist);

function post(body?: unknown): Request {
  return new Request('http://localhost/api/guilds/wishlist', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/guilds/wishlist', () => {
  it('requires sign-in and a cardId', async () => {
    expect((await POST(post({ cardId: 'card-1' }))).status).toBe(401);

    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect(mockedSet).not.toHaveBeenCalled();
  });

  it('showcases the want at 200', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedSet.mockResolvedValue({ kind: 'ok', cardId: 'card-1', displayTitle: 'Ada Lovelace' });
    const res = await POST(post({ cardId: 'card-1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cardId: 'card-1', displayTitle: 'Ada Lovelace' });
  });

  it('maps guildless callers to 403 and unknown cards to 404', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedSet.mockResolvedValue({ kind: 'not_member' });
    expect((await POST(post({ cardId: 'card-1' }))).status).toBe(403);
    mockedSet.mockResolvedValue({ kind: 'unknown_card' });
    expect((await POST(post({ cardId: 'nope' }))).status).toBe(404);
  });
});
