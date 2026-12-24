/**
 * lib/whole-collection.test.ts
 * ---------------------------------------------------------------------------
 * The whole-collection loader reads every page of the player's collection:
 * a big collection's Commons sit past the first page, rarest first.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard, CollectionResponse } from '@/lib/api-client';
import { COLLECTION_PAGE_SIZE, getWholeCollection } from './whole-collection';

vi.mock('@/lib/api-client', () => ({ getCollection: vi.fn() }));

import { getCollection } from '@/lib/api-client';

const mockedCollection = vi.mocked(getCollection);

function copies(prefix: string, count: number): CollectionCard[] {
  return Array.from(
    { length: count },
    (_, index) => ({ userCardId: `${prefix}${index}` }) as CollectionCard,
  );
}

function page(cards: CollectionCard[], total: number, filtered?: number): CollectionResponse {
  return {
    cards,
    totalCount: total,
    ...(filtered === undefined ? {} : { filteredCount: filtered }),
    returnedCount: cards.length,
    userTags: [],
    userCollections: [],
    coins: 0,
    username: 'player',
    subscriptionTier: 'FREE',
    isPro: false,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('getWholeCollection', () => {
  it('reads every page until the collection ends', async () => {
    mockedCollection
      .mockResolvedValueOnce(page(copies('a', COLLECTION_PAGE_SIZE), 1_207))
      .mockResolvedValueOnce(page(copies('b', COLLECTION_PAGE_SIZE), 1_207))
      .mockResolvedValueOnce(page(copies('c', 207), 1_207));

    const cards = await getWholeCollection();

    expect(cards).toHaveLength(1_207);
    expect(mockedCollection.mock.calls.map(([query]) => query?.offset)).toEqual([0, 500, 1_000]);
    expect(cards[500]?.userCardId).toBe('b0');
  });

  it('asks once when the first page holds everything', async () => {
    mockedCollection.mockResolvedValueOnce(page(copies('a', 3), 3));
    await expect(getWholeCollection()).resolves.toHaveLength(3);
    expect(mockedCollection).toHaveBeenCalledTimes(1);
  });

  it('stops on an exactly full last page without asking for an empty one', async () => {
    mockedCollection.mockResolvedValueOnce(
      page(copies('a', COLLECTION_PAGE_SIZE), COLLECTION_PAGE_SIZE),
    );
    await getWholeCollection();
    expect(mockedCollection).toHaveBeenCalledTimes(1);
  });

  it('keeps the filter on every page and stops at the filtered count', async () => {
    mockedCollection
      .mockResolvedValueOnce(page(copies('a', COLLECTION_PAGE_SIZE), 2_000, 600))
      .mockResolvedValueOnce(page(copies('b', 100), 2_000, 600));

    const cards = await getWholeCollection({ q: 'Coral reef' });

    expect(cards).toHaveLength(600);
    expect(mockedCollection.mock.calls.map(([query]) => query)).toEqual([
      { q: 'Coral reef', facets: false, limit: COLLECTION_PAGE_SIZE, offset: 0 },
      { q: 'Coral reef', facets: false, limit: COLLECTION_PAGE_SIZE, offset: COLLECTION_PAGE_SIZE },
    ]);
  });

  it('gives up after 200 pages even if the server keeps answering full pages', async () => {
    mockedCollection.mockImplementation(async () =>
      page(copies('x', COLLECTION_PAGE_SIZE), Number.MAX_SAFE_INTEGER),
    );
    await getWholeCollection();
    expect(mockedCollection).toHaveBeenCalledTimes(200);
  });

  it('shares one load between calls made while it is running', async () => {
    let release: (value: CollectionResponse) => void = () => {};
    mockedCollection.mockReturnValueOnce(
      new Promise<CollectionResponse>((resolve) => {
        release = resolve;
      }),
    );
    const first = getWholeCollection();
    const second = getWholeCollection();
    release(page(copies('a', 2), 2));
    const [a, b] = await Promise.all([first, second]);

    expect(mockedCollection).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
  });

  it('reads afresh once the earlier load has finished', async () => {
    mockedCollection
      .mockResolvedValueOnce(page(copies('a', 4), 4))
      .mockResolvedValueOnce(page(copies('b', 3), 3));
    await expect(getWholeCollection()).resolves.toHaveLength(4);
    await expect(getWholeCollection()).resolves.toHaveLength(3);
    expect(mockedCollection).toHaveBeenCalledTimes(2);
  });

  it('does not share loads with different filters', async () => {
    mockedCollection.mockResolvedValue(page(copies('a', 1), 1));
    await Promise.all([getWholeCollection(), getWholeCollection({ q: 'Coral reef' })]);
    expect(mockedCollection).toHaveBeenCalledTimes(2);
  });

  it('lets a later call retry after a failed load', async () => {
    mockedCollection
      .mockRejectedValueOnce(new Error('connection closed'))
      .mockResolvedValueOnce(page(copies('a', 2), 2));
    await expect(getWholeCollection()).rejects.toThrow('connection closed');
    await expect(getWholeCollection()).resolves.toHaveLength(2);
  });
});
