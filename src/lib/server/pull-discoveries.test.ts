import { beforeEach, describe, expect, it, vi } from 'vitest';

const userCardFindMany = vi.fn();
const cardFindMany = vi.fn();
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userCard: { findMany: (...args: unknown[]) => userCardFindMany(...args) },
    card: { findMany: (...args: unknown[]) => cardFindMany(...args) },
  },
}));

import { discoveryTitleSets, flagDiscoveries } from './pull-discoveries';

beforeEach(() => {
  userCardFindMany.mockReset();
  cardFindMany.mockReset();
});

describe('flagDiscoveries', () => {
  it('flags cards the player did not own and nobody had pulled', async () => {
    userCardFindMany.mockResolvedValue([{ cardId: 'owned' }]);
    cardFindMany.mockResolvedValue([{ id: 'owned' }, { id: 'pulled' }]);
    const out = await flagDiscoveries('p1', [{ id: 'owned' }, { id: 'pulled' }, { id: 'fresh' }]);
    expect(out).toEqual([
      { id: 'owned' },
      { id: 'pulled', newToCollection: true },
      { id: 'fresh', newToCollection: true, worldFirst: true },
    ]);
    expect(userCardFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'p1', cardId: { in: ['owned', 'pulled', 'fresh'] } },
      }),
    );
  });

  it('opens the pack without markers when the lookup fails', async () => {
    userCardFindMany.mockRejectedValue(new Error('db down'));
    cardFindMany.mockResolvedValue([]);
    const cards = [{ id: 'a' }];
    expect(await flagDiscoveries('p1', cards)).toEqual([{ id: 'a' }]);
  });
});

describe('discoveryTitleSets', () => {
  it('returns owned and already-pulled titles', async () => {
    userCardFindMany.mockResolvedValue([{ card: { wikiTitle: 'Moon' } }]);
    cardFindMany.mockResolvedValue([{ wikiTitle: 'Moon' }, { wikiTitle: 'Mars' }]);
    const sets = await discoveryTitleSets('p1', ['Moon', 'Mars', 'Venus']);
    expect(sets.ok).toBe(true);
    expect([...sets.owned]).toEqual(['Moon']);
    expect([...sets.pulled].sort()).toEqual(['Mars', 'Moon']);
  });

  it('reports failure so the stream shows no markers', async () => {
    userCardFindMany.mockRejectedValue(new Error('db down'));
    cardFindMany.mockResolvedValue([]);
    expect((await discoveryTitleSets('p1', ['Moon'])).ok).toBe(false);
  });
});
