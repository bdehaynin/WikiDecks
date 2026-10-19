import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  guard: vi.fn(),
  query: vi.fn(),
  findCards: vi.fn(),
  transaction: vi.fn(),
  debit: vi.fn(),
  createCopies: vi.fn(),
  createPurchase: vi.fn(),
  findUser: vi.fn(),
  repairCatalogue: vi.fn(),
  themedCounts: vi.fn(),
  sampleThemedArticle: vi.fn(),
  resolveCard: vi.fn(),
  materialize: vi.fn(),
  taxonomy: vi.fn(),
  toPackDisplayCard: vi.fn((card) => card),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mocks.guard }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.query,
    $transaction: mocks.transaction,
    card: { findMany: mocks.findCards },
    themedPackTaxonomyState: { findUnique: mocks.taxonomy },
  },
}));
vi.mock('@/lib/server/catalogue-maintenance', () => ({
  ensureCatalogueDerivedData: mocks.repairCatalogue,
}));
vi.mock('@/lib/server/catalogue-source-index', () => ({
  getThemedSourceIndexCounts: mocks.themedCounts,
  sampleThemedSourceIndexArticle: mocks.sampleThemedArticle,
}));
vi.mock('@/lib/server/source-card-materializer', () => ({
  materializeSourceCards: mocks.materialize,
}));
vi.mock('@/lib/server/pack-resolver', () => ({ toPackDisplayCard: mocks.toPackDisplayCard }));

import { POST } from './route';
import { WikipediaBudgetExceededError } from '@/lib/wikipedia';

function card(id: string, index: number) {
  return {
    poolSize: 12,
    id,
    wikiTitle: `Card ${index}`,
    displayTitle: `Card ${index}`,
    snippet: `Description ${index}`,
    isSensitive: false,
    imageUrl: null,
    customImageUrl: null,
    pageUrl: null,
    rarity: 'COMMON',
    atk: 40 + index,
    def: 35 + index,
    pageviews: 1000 + index,
    categories: ['Physics'],
  };
}

function post(body: unknown): Request {
  return new Request('https://example.test/api/packs/open-themed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue('player');
  mocks.guard.mockResolvedValue({ allowed: true });
  mocks.repairCatalogue.mockResolvedValue(undefined);
  mocks.themedCounts.mockResolvedValue({});
  mocks.taxonomy.mockResolvedValue({ activeVersion: 'v4' });
  mocks.materialize.mockImplementation(async (articles: Array<{ wikiTitle: string }>) =>
    Promise.all(articles.map((article) => mocks.resolveCard(article.wikiTitle))),
  );
  mocks.findCards.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.map((id) => ({ id })),
  );
  mocks.toPackDisplayCard.mockImplementation((card) => card);
  mocks.query.mockResolvedValue(
    Array.from({ length: 5 }, (_, index) => card(`card-${index}`, index)),
  );
  mocks.debit.mockResolvedValue({ count: 1 });
  mocks.createCopies.mockResolvedValue({ count: 5 });
  mocks.createPurchase.mockResolvedValue({
    id: 'purchase',
    createdAt: new Date('2026-10-13T00:00:00Z'),
  });
  mocks.findUser.mockResolvedValue({ coins: 100 });
  mocks.transaction.mockImplementation(async (operation: (tx: unknown) => unknown) =>
    operation({
      user: { updateMany: mocks.debit, findUnique: mocks.findUser },
      userCard: { createMany: mocks.createCopies },
      packPurchase: { create: mocks.createPurchase },
    }),
  );
});

describe('POST /api/packs/open-themed', () => {
  it('requires sign-in before querying the catalogue', async () => {
    mocks.session.mockResolvedValue(null);
    const response = await POST(post({ theme: 'science-technology' }));
    expect(response.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('uses indexed themed memberships and returns only a seeded bounded sample', async () => {
    const response = await POST(post({ theme: 'science-technology' }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.slots).toHaveLength(5);
    expect(mocks.transaction).toHaveBeenCalledOnce();

    const template = mocks.query.mock.calls[0]?.[0] as TemplateStringsArray;
    const sql = template.join('?');
    expect(sql).toContain('"themedPackKeys" @>');
    expect(sql).toContain('ORDER BY md5(card."id" || ?), card."id"');
    expect(sql).not.toContain('SELECT * FROM "cards"');
    expect(mocks.query.mock.calls[0]).toContain('science-technology');
    expect(mocks.query.mock.calls[0]).toContain(5);
  });

  it('materializes selected articles from the complete themed source index', async () => {
    let sample = 0;
    mocks.themedCounts.mockResolvedValue({ COMMON: 100 });
    mocks.sampleThemedArticle.mockImplementation(async () => {
      sample += 1;
      return {
        pageId: sample,
        wikiTitle: `Indexed themed article ${sample}`,
        views: 100,
        articleBytes: 1000,
        rarity: 'COMMON',
        themeRank: sample - 1,
        sourceRank: sample - 1,
      };
    });
    mocks.resolveCard.mockImplementation(
      async (wikiTitle) =>
        ({
          kind: 'ok',
          created: true,
          card: {
            id: `card-${wikiTitle}`,
            wikiTitle: String(wikiTitle),
            displayTitle: String(wikiTitle),
            snippet: 'Source article description.',
            isSensitive: false,
            imageUrl: null,
            pageUrl: null,
            rarity: 'COMMON',
            rarityLabel: 'Common',
            atk: 40,
            def: 35,
            power: 75,
            pageviews: 100,
            categories: ['Physics'],
          },
        }) as never,
    );

    const response = await POST(post({ theme: 'science-technology' }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.slots).toHaveLength(5);
    expect(mocks.sampleThemedArticle).toHaveBeenCalledTimes(5);
    expect(mocks.resolveCard).toHaveBeenCalledTimes(5);
    expect(mocks.materialize).toHaveBeenCalledTimes(1);
    expect(mocks.materialize).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ pageId: 1, views: 100 })]),
      { deadline: expect.any(Number) },
    );
    expect(mocks.resolveCard.mock.calls.map(([title]) => title)).toEqual(
      Array.from({ length: 5 }, (_, index) => `Indexed themed article ${index + 1}`),
    );
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.findCards).toHaveBeenCalledWith({
      where: {
        id: {
          in: Array.from({ length: 5 }, (_, index) => `card-Indexed themed article ${index + 1}`),
        },
        themedPackKeys: { has: 'science-technology' },
        themeAssignmentVersion: 'v4',
      },
      select: { id: true },
    });
  });

  it('skips source-index articles whose resolved cards lack the requested theme membership', async () => {
    let sample = 0;
    mocks.themedCounts.mockResolvedValue({ COMMON: 100 });
    mocks.sampleThemedArticle.mockImplementation(async () => {
      sample += 1;
      return {
        pageId: sample,
        wikiTitle: `Indexed themed article ${sample}`,
        views: 100,
        articleBytes: 1000,
        rarity: 'COMMON',
        themeRank: sample - 1,
        sourceRank: sample - 1,
      };
    });
    mocks.resolveCard.mockImplementation(
      async (wikiTitle) =>
        ({
          kind: 'ok',
          created: true,
          card: {
            ...card(`card-${wikiTitle}`, Number(String(wikiTitle).split(' ').at(-1))),
            wikiTitle: String(wikiTitle),
            displayTitle: String(wikiTitle),
          },
        }) as never,
    );
    mocks.findCards.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.filter((id) => id !== 'card-Indexed themed article 1').map((id) => ({ id })),
    );

    const response = await POST(post({ theme: 'science-technology' }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.slots).toHaveLength(5);
    expect(
      body.slots.every(
        (slot: { card: { id: string } }) => slot.card.id !== 'card-Indexed themed article 1',
      ),
    ).toBe(true);
    expect(mocks.resolveCard).toHaveBeenCalledTimes(6);
  });

  it('preserves the too-small-pool response without charging', async () => {
    mocks.query.mockResolvedValue(
      Array.from({ length: 4 }, (_, index) => ({ ...card(`small-${index}`, index), poolSize: 4 })),
    );
    const response = await POST(post({ theme: 'science-technology' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'THEME_POOL_TOO_SMALL', poolSize: 4 });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it('stops a slow upstream hydration without charging for a pack', async () => {
    mocks.themedCounts.mockResolvedValue({ COMMON: 100 });
    mocks.sampleThemedArticle.mockResolvedValue({
      pageId: 1,
      wikiTitle: 'Slow article',
      views: 1,
      articleBytes: 1000,
    });
    mocks.materialize.mockRejectedValue(new WikipediaBudgetExceededError());
    const response = await POST(post({ theme: 'science-technology' }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'WIKIPEDIA_TIMEOUT' });
    expect(mocks.debit).not.toHaveBeenCalled();
  });

  it('rejects unknown themes before querying the database', async () => {
    const response = await POST(post({ theme: 'not-a-theme' }));
    expect(response.status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
