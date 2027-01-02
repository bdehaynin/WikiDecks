/**
 * app/api/users/inventory/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the public inventory: userId validation, 404s, and the
 * search/tag/paging passthrough that powers the profile collection tab.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { wishedAmong } from '@/lib/server/friends-want';
import { getPublicInventory } from '@/lib/server/trades';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn(async () => null) }));
vi.mock('@/lib/server/profile-access', () => ({ canViewProfile: vi.fn(async () => true) }));
vi.mock('@/lib/server/friends-want', () => ({ wishedAmong: vi.fn(async () => ['c-2']) }));
vi.mock('@/lib/server/trades', () => ({ getPublicInventory: vi.fn() }));

const mockedInventory = vi.mocked(getPublicInventory);

function get(url: string): Request {
  return new Request(`http://localhost/api/users/inventory${url}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedInventory.mockResolvedValue({
    user: { id: 'u-1', username: 'Pal' },
    cards: [],
    totalCount: 0,
    returnedCount: 0,
    userTags: [],
    userCollections: [],
    userCollectionCounts: {},
  });
});

describe('GET /api/users/inventory', () => {
  it('requires a userId and known player', async () => {
    expect((await GET(get(''))).status).toBe(400);
    expect((await GET(get('?userId='))).status).toBe(400);
    mockedInventory.mockResolvedValue({
      user: null,
      cards: [],
      totalCount: 0,
      returnedCount: 0,
      userTags: [],
      userCollections: [],
      userCollectionCounts: {},
    });
    expect((await GET(get('?userId=nope'))).status).toBe(404);
  });

  it('forwards search, tag, collection, sort and paging to the builder', async () => {
    const res = await GET(
      get('?userId=u-1&q=ada&tag=fire&category=Physics&sort=name&limit=60&offset=60'),
    );
    expect(res.status).toBe(200);
    expect(mockedInventory).toHaveBeenCalledWith('u-1', {
      q: 'ada',
      tag: 'fire',
      category: 'Physics',
      sort: 'name',
      limit: 60,
      offset: 60,
    });
    expect(await res.json()).toEqual(
      expect.objectContaining({ totalCount: 0, userTags: [], note: expect.any(String) }),
    );
  });

  it('compares with the cards of the reader, never of anyone named in the address', async () => {
    await GET(get('?userId=u-1&missing=1'));
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-1',
      expect.not.objectContaining({ missingFrom: expect.anything() }),
    );
    vi.mocked(getCurrentUserId).mockResolvedValueOnce('u-me');
    await GET(get('?userId=u-1&missing=1&missingFrom=u-other'));
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-1',
      expect.objectContaining({ missingFrom: 'u-me' }),
    );
  });

  it("filters by the reader's own wishlist only", async () => {
    await GET(get('?userId=u-1&wished=1'));
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-1',
      expect.not.objectContaining({ wishedBy: expect.anything() }),
    );
    vi.mocked(getCurrentUserId).mockResolvedValueOnce('u-me');
    await GET(get('?userId=u-1&wished=1&wishedBy=u-other'));
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-1',
      expect.objectContaining({ wishedBy: 'u-me' }),
    );
  });

  it('marks what the reader wishes for, when asked to', async () => {
    const answer = async (query: string) => (await GET(get(`?userId=u-1${query}`))).json();
    expect((await answer('&marks=1')).wantedIds).toBeUndefined();
    vi.mocked(getCurrentUserId).mockResolvedValueOnce('u-me');
    expect((await answer('&marks=1')).wantedIds).toEqual(['c-2']);
    expect(wishedAmong).toHaveBeenCalledExactlyOnceWith('u-me', []);
  });

  it('forwards paging by stack', async () => {
    await GET(get('?userId=u-1&piles=1'));
    expect(mockedInventory).toHaveBeenLastCalledWith('u-1', { piles: true, sort: 'date-added' });
  });

  it('forwards a known rarity and ignores an unknown one', async () => {
    await GET(get('?userId=u-1&rarity=RARE'));
    expect(mockedInventory).toHaveBeenLastCalledWith('u-1', { rarity: 'RARE', sort: 'date-added' });
    await GET(get('?userId=u-1&rarity=SHINY'));
    expect(mockedInventory).toHaveBeenLastCalledWith('u-1', { sort: 'date-added' });
    await GET(get('?userId=u-1&categoryText=sports'));
    expect(mockedInventory).toHaveBeenLastCalledWith('u-1', {
      categoryText: 'sports',
      sort: 'date-added',
    });
  });

  it('omits absent filters', async () => {
    await GET(get('?userId=u-1'));
    expect(mockedInventory).toHaveBeenCalledWith('u-1', { sort: 'date-added' });
  });
});
