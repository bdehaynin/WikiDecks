/**
 * app/api/wishlist/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the public wishlist: userId validation, 404s and the
 * signed-in want/unwant mutations.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import {
  addWishlist,
  listWishlist,
  removeWishlist,
  removeWishlistBulk,
} from '@/lib/server/wishlist';
import { GET } from './route';
import { POST as want } from './want/route';
import { POST as unwant } from './unwant/route';
import { POST as unwantBulk } from './unwant/bulk/route';

vi.mock('@/lib/server/profile-access', () => ({ canViewProfile: vi.fn(async () => true) }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/wishlist', () => ({
  listWishlist: vi.fn(),
  addWishlist: vi.fn(),
  removeWishlist: vi.fn(),
  removeWishlistBulk: vi.fn(),
  WISHLIST_BULK_MAX: 500,
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedList = vi.mocked(listWishlist);
const mockedAdd = vi.mocked(addWishlist);
const mockedRemove = vi.mocked(removeWishlist);
const mockedRemoveBulk = vi.mocked(removeWishlistBulk);

function post(body?: unknown): Request {
  return new Request('http://localhost/api/wishlist/want', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue('u-1');
  mockedList.mockResolvedValue({ user: { id: 'u-1', username: 'Pal' }, cards: [], total: 0 });
});

describe('GET /api/wishlist', () => {
  it('requires a userId and reports unknown players', async () => {
    expect((await GET(new Request('http://localhost/api/wishlist'))).status).toBe(400);
    mockedList.mockResolvedValue({ user: null, cards: [], total: 0 });
    expect((await GET(new Request('http://localhost/api/wishlist?userId=nope'))).status).toBe(404);
  });

  it('returns the wanted articles', async () => {
    const res = await GET(new Request('http://localhost/api/wishlist?userId=u-1'));
    expect(res.status).toBe(200);
    expect(mockedList).toHaveBeenCalledWith('u-1', { withLots: true });
  });

  it('passes paging and search through', async () => {
    await GET(new Request('http://localhost/api/wishlist?userId=u-1&limit=20&offset=40&q=ada'));
    expect(mockedList).toHaveBeenCalledWith('u-1', {
      limit: 20,
      offset: 40,
      q: 'ada',
      withLots: true,
    });
  });
});

it("counts what the reader owns on another player's list, never on their own", async () => {
  await GET(new Request('http://localhost/api/wishlist?userId=u-2&owned=1'));
  expect(mockedList).toHaveBeenLastCalledWith('u-2', { viewerId: 'u-1', ownedOnly: true });
  await GET(new Request('http://localhost/api/wishlist?userId=u-1&owned=1'));
  expect(mockedList).toHaveBeenLastCalledWith('u-1', { withLots: true });
});

describe('POST /api/wishlist/want', () => {
  it('requires sign-in and an article identifier', async () => {
    mockedUserId.mockResolvedValue(null);
    expect((await want(post({ cardId: 'c-1' }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await want(post({}))).status).toBe(400);
  });

  it('wants unknown cards with a 404 and known cards with a 201', async () => {
    mockedAdd.mockResolvedValue({ ok: false, reason: 'UNKNOWN_CARD' });
    expect((await want(post({ cardId: 'nope' }))).status).toBe(404);
    mockedAdd.mockResolvedValue({
      ok: true,
      card: { cardId: 'c-1', displayTitle: 'Ada Lovelace' } as never,
    });
    const res = await want(post({ cardId: 'c-1' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ cardId: 'c-1', displayTitle: 'Ada Lovelace' });
  });
});

describe('POST /api/wishlist/unwant', () => {
  it('requires sign-in and a cardId', async () => {
    mockedUserId.mockResolvedValue(null);
    expect((await unwant(post({ cardId: 'c-1' }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await unwant(post({}))).status).toBe(400);
  });

  it('reports removal', async () => {
    mockedRemove.mockResolvedValue({ removed: true });
    const res = await unwant(post({ cardId: 'c-1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cardId: 'c-1', removed: true });
    expect(mockedRemove).toHaveBeenCalledWith('u-1', { cardId: 'c-1' });
  });

  it('removes wishlist entries created before an article is playable', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedRemove.mockResolvedValue({ removed: true });
    const res = await unwant(post({ wikiTitle: 'Unloaded article' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ wikiTitle: 'Unloaded article', removed: true });
    expect(mockedRemove).toHaveBeenCalledWith('u-1', { wikiTitle: 'Unloaded article' });
  });
});

describe('POST /api/wishlist/unwant/bulk', () => {
  it('requires sign-in and one valid target', async () => {
    mockedUserId.mockResolvedValue(null);
    expect((await unwantBulk(post({ all: true }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await unwantBulk(post({}))).status).toBe(400);
    expect((await unwantBulk(post({ wikiTitles: [] }))).status).toBe(400);
    expect((await unwantBulk(post({ wikiTitles: Array(501).fill('A') }))).status).toBe(400);
    expect((await unwantBulk(post({ category: 'Not a curated set' }))).status).toBe(400);
    expect(mockedRemoveBulk).not.toHaveBeenCalled();
  });

  it('removes titles, a whole set, or everything', async () => {
    mockedRemoveBulk.mockResolvedValue({ removed: 2 });
    const res = await unwantBulk(post({ wikiTitles: ['Ada Lovelace', 'Ada Lovelace', 'Zinc'] }));
    expect(await res.json()).toEqual({ removed: 2 });
    expect(mockedRemoveBulk).toHaveBeenLastCalledWith('u-1', {
      wikiTitles: ['Ada Lovelace', 'Zinc'],
    });
    await unwantBulk(post({ category: 'The Periodic Table' }));
    expect(mockedRemoveBulk).toHaveBeenLastCalledWith('u-1', { category: 'The Periodic Table' });
    await unwantBulk(post({ all: true }));
    expect(mockedRemoveBulk).toHaveBeenLastCalledWith('u-1', { all: true });
  });
});
