import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  find: vi.fn(),
  source: vi.fn(),
  profiles: vi.fn(),
  persist: vi.fn(),
  taxonomy: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    card: { findMany: mocks.find, update: mocks.update },
    themedPackTaxonomyState: { findUnique: mocks.taxonomy },
  },
}));
vi.mock('./catalogue-source-index', () => ({ getActiveSourceIndex: mocks.source }));
vi.mock('./environment-card-profiles', () => ({ getSourceIndexCardProfiles: mocks.profiles }));
vi.mock('./wiki-card-resolver', () => ({
  persistProfile: mocks.persist,
  toResolvedCard: (row: unknown) => row,
}));
import { materializeSourceCards } from './source-card-materializer';

const articles = [
  { pageId: 1, wikiTitle: 'Already stored', views: 12, articleBytes: 1000 },
  { pageId: 2, wikiTitle: 'New article', views: 34, articleBytes: 1000 },
  { pageId: 3, wikiTitle: 'Removed article', views: 56, articleBytes: 1000 },
];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.source.mockResolvedValue({ id: 'snapshot' });
  mocks.taxonomy.mockResolvedValue({ activeVersion: 'v4' });
  mocks.find.mockResolvedValue([
    {
      id: 'existing',
      wikiTitle: 'Already stored',
      statsSourceIndexId: 'snapshot',
      themeAssignmentVersion: 'v4',
    },
  ]);
  mocks.profiles.mockResolvedValue([{ wikiTitle: 'New article' }, null]);
  mocks.persist.mockResolvedValue({ id: 'new', wikiTitle: 'New article' });
});
describe('source card materialization', () => {
  it('keeps cached cards, batches only missing articles, and preserves failed slots for replacement', async () => {
    const result = await materializeSourceCards(articles);
    expect(mocks.profiles).toHaveBeenCalledTimes(1);
    expect(mocks.profiles).toHaveBeenCalledWith(articles.slice(1));
    expect(mocks.persist).toHaveBeenCalledTimes(1);
    expect(result).toEqual([
      expect.objectContaining({
        kind: 'ok',
        created: false,
        card: expect.objectContaining({ id: 'existing' }),
      }),
      expect.objectContaining({
        kind: 'ok',
        created: true,
        card: expect.objectContaining({ id: 'new' }),
      }),
      null,
    ]);
  });
  it('refreshes cards from a different snapshot instead of trusting stale traffic', async () => {
    mocks.find.mockResolvedValue([{ wikiTitle: 'Already stored', statsSourceIndexId: 'old' }]);
    mocks.profiles.mockResolvedValue([]);
    await materializeSourceCards(articles.slice(0, 1));
    expect(mocks.profiles).toHaveBeenCalledWith(articles.slice(0, 1));
  });
  it('refreshes obsolete theme labels without rehydrating cached article content', async () => {
    mocks.find.mockResolvedValue([
      {
        id: 'cached',
        wikiTitle: 'Already stored',
        statsSourceIndexId: 'snapshot',
        themeAssignmentVersion: 'v3',
        categories: ['Medical emergencies'],
      },
    ]);
    await materializeSourceCards(articles.slice(0, 1));
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'cached' },
      data: { categories: ['Medical emergencies'] },
    });
    expect(mocks.profiles).not.toHaveBeenCalled();
  });
});
