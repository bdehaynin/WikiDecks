import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ThemedPacks from '@/lib/packs/themed';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  guard: vi.fn(),
  query: vi.fn(),
  transaction: vi.fn(),
  debit: vi.fn(),
  createCopies: vi.fn(),
  createPurchase: vi.fn(),
  findUser: vi.fn(),
  repairCatalogue: vi.fn(),
  themedCounts: vi.fn(),
  sampleThemedArticle: vi.fn(),
  resolveCard: vi.fn(),
  toPackDisplayCard: vi.fn((card) => card),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mocks.guard }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: mocks.query,
    $transaction: mocks.transaction,
    user: { findUnique: mocks.findUser },
  },
}));
vi.mock('@/lib/server/catalogue-maintenance', () => ({
  ensureCatalogueDerivedData: mocks.repairCatalogue,
}));
vi.mock('@/lib/server/catalogue-source-index', () => ({
  getThemedSourcePool: async (slug: string) => ({
    scope: 'primary',
    counts: await mocks.themedCounts(slug),
  }),
  sampleThemedSourceIndexArticle: mocks.sampleThemedArticle,
}));
/** Test switches for the resolver stand-in below. */
const reverseResolution = vi.hoisted(() => ({ value: false }));
const artworkHints = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/server/wiki-card-resolver', () => ({
  // Resolves each title through `mocks.resolveCard`, reporting progress like the real one:
  // in input order by default, or in reverse to prove the route re-orders for the reveal.
  getOrCreateWikiCards: async (
    requests: Array<{ title: string; views?: number }>,
    progress?: {
      onResult?: (position: number, result: unknown) => void;
      onArtwork?: (position: number, imageUrl: string) => void;
    },
  ) => {
    if (artworkHints.value)
      requests.forEach((request, position) =>
        progress?.onArtwork?.(position, `https://example.test/hint-${request.title}.jpg`),
      );
    const results: unknown[] = requests.map(() => undefined);
    const positions = requests.map((_, position) => position);
    if (reverseResolution.value) positions.reverse();
    for (const position of positions) {
      const request = requests[position]!;
      results[position] = await mocks.resolveCard(request.title, request.views);
      progress?.onResult?.(position, results[position]);
    }
    return results;
  },
}));
vi.mock('@/lib/server/pack-resolver', () => ({ toPackDisplayCard: mocks.toPackDisplayCard }));
// These tests cover the broad permanent themes' opening path, which the shop has retired.
vi.mock('@/lib/packs/themed', async (importOriginal) => ({
  ...(await importOriginal<typeof ThemedPacks>()),
  CORE_THEMED_PACKS_ON_SALE: true,
}));

import { POST } from './route';

function card(id: string, index: number) {
  return {
    poolSize: 12,
    id,
    wikiTitle: `Card ${index}`,
    displayTitle: `Card ${index}`,
    snippet: `Description ${index}`,
    extract: `Opening paragraph ${index}.`,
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
  reverseResolution.value = false;
  artworkHints.value = false;
  mocks.session.mockResolvedValue('player');
  mocks.guard.mockResolvedValue({ allowed: true });
  mocks.repairCatalogue.mockResolvedValue(undefined);
  mocks.themedCounts.mockResolvedValue({});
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
      card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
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

  it('uses indexed primary themes and returns only a seeded bounded sample', async () => {
    const response = await POST(post({ theme: 'science-technology' }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.slots).toHaveLength(5);
    for (const slot of body.slots) expect(slot.card.extract).toMatch(/^Opening paragraph \d\.$/);
    expect(mocks.transaction).toHaveBeenCalledOnce();

    const template = mocks.query.mock.calls[0]?.[0] as TemplateStringsArray;
    const sql = template.join('?');
    expect(sql).toContain('card."primaryThemedPackKey" = ?');
    expect(sql).not.toContain('"themedPackKeys"');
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
    expect(mocks.resolveCard.mock.calls.map(([title]) => title)).toEqual(
      Array.from({ length: 5 }, (_, index) => `Indexed themed article ${index + 1}`),
    );
    expect(mocks.query).not.toHaveBeenCalled();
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

  it('rejects unknown themes before querying the database', async () => {
    const response = await POST(post({ theme: 'not-a-theme' }));
    expect(response.status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});

describe('POST /api/packs/open-themed as an event stream', () => {
  const RARITIES = ['RARE', 'COMMON', 'LEGENDARY', 'COMMON', 'SUPER_RARE'] as const;

  function streamPost(body: unknown): Request {
    return new Request('https://example.test/api/packs/open-themed', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
      body: JSON.stringify(body),
    });
  }

  /** Reads events as they arrive; `next()` resolves with the following event or null at the end. */
  function eventReader(response: Response) {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    return async function next(): Promise<Record<string, unknown> | null> {
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          return JSON.parse(line) as Record<string, unknown>;
        }
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
      }
    };
  }
  async function allEvents(response: Response) {
    const next = eventReader(response);
    const events: Array<Record<string, unknown>> = [];
    for (let event = await next(); event; event = await next()) events.push(event);
    return events;
  }

  function resolved(wikiTitle: string, rarity: string) {
    return {
      kind: 'ok',
      created: true,
      card: {
        id: `card-${wikiTitle}`,
        wikiTitle,
        displayTitle: wikiTitle,
        snippet: 'Source article description.',
        isSensitive: false,
        imageUrl: `https://example.test/${wikiTitle}.jpg`,
        pageUrl: null,
        rarity,
        atk: 40,
        def: 35,
        pageviews: 100,
        categories: ['Physics'],
      },
    };
  }

  /** Articles are drawn with mixed rarities; `rarityOf` remembers each title's rarity. */
  function sampleMixedRarities() {
    let sample = 0;
    const rarityOf = new Map<string, string>();
    mocks.themedCounts.mockResolvedValue({ COMMON: 100 });
    mocks.sampleThemedArticle.mockImplementation(async () => {
      const rarity = RARITIES[sample % RARITIES.length]!;
      sample += 1;
      const wikiTitle = `Article ${sample}`;
      rarityOf.set(wikiTitle, rarity);
      return {
        pageId: sample,
        wikiTitle,
        views: 100 + sample,
        articleBytes: 1000,
        rarity,
        themeRank: sample - 1,
        sourceRank: sample - 1,
      };
    });
    mocks.resolveCard.mockImplementation(
      async (wikiTitle: string) => resolved(wikiTitle, rarityOf.get(wikiTitle)!) as never,
    );
    return rarityOf;
  }

  it('sends the reveal order first, then each card in order, then the committed purchase', async () => {
    sampleMixedRarities();
    const response = await POST(streamPost({ theme: 'science-technology' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/x-ndjson');
    const events = await allEvents(response);

    expect(events.map((event) => event.type)).toEqual([
      'lineup',
      'slot',
      'slot',
      'slot',
      'slot',
      'slot',
      'done',
    ]);
    const lineup = events[0] as { slots: Array<{ slot: number; rarity: string }> };
    // Ascending rarity, known from the index before any card is built.
    expect(lineup.slots.map((slot) => slot.rarity)).toEqual([
      'COMMON',
      'COMMON',
      'RARE',
      'SUPER_RARE',
      'LEGENDARY',
    ]);
    const slots = events.slice(1, 6) as Array<{
      slot: number;
      rarity: string;
      card: { wikiTitle: string; userCardId?: string };
    }>;
    expect(slots.map((slot) => slot.slot)).toEqual([0, 1, 2, 3, 4]);
    expect(slots.map((slot) => slot.rarity)).toEqual(lineup.slots.map((slot) => slot.rarity));
    // No owned-copy id before the purchase exists.
    expect(slots.every((slot) => slot.card.userCardId === undefined)).toBe(true);
    const done = events[6] as { purchaseId: string; coinsRemaining: number; userCardIds: string[] };
    expect(done).toMatchObject({ purchaseId: 'purchase', coinsRemaining: 100 });
    expect(done.userCardIds).toHaveLength(5);
    expect(new Set(done.userCardIds).size).toBe(5);
    expect(mocks.transaction).toHaveBeenCalledOnce();
    // The index's pageviews go with each title, so new cards skip the pageviews request.
    expect(mocks.resolveCard.mock.calls.every(([, views]) => typeof views === 'number')).toBe(true);
  });

  it('delivers the first card while later cards are still being built', async () => {
    sampleMixedRarities();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = mocks.resolveCard.getMockImplementation()!;
    let calls = 0;
    mocks.resolveCard.mockImplementation(async (wikiTitle: string, views: number) => {
      calls += 1;
      // The resolver is asked in reveal order: hold every card after the first.
      if (calls > 1) await gate;
      return base(wikiTitle, views);
    });
    const response = await POST(streamPost({ theme: 'science-technology' }));
    const next = eventReader(response);
    expect((await next())?.type).toBe('lineup');
    const first = await next();
    expect(first).toMatchObject({ type: 'slot', slot: 0 });
    // Nothing has been charged while cards are still arriving.
    expect(mocks.transaction).not.toHaveBeenCalled();
    release();
    const rest: string[] = [];
    for (let event = await next(); event; event = await next()) rest.push(String(event.type));
    expect(rest).toEqual(['slot', 'slot', 'slot', 'slot', 'done']);
  });

  it('holds a finished card back until every earlier slot has been sent', async () => {
    sampleMixedRarities();
    const base = mocks.resolveCard.getMockImplementation()!;
    const order: string[] = [];
    mocks.resolveCard.mockImplementation(async (wikiTitle: string, views: number) => {
      order.push(wikiTitle);
      return base(wikiTitle, views);
    });
    reverseResolution.value = true;
    const events = await allEvents(await POST(streamPost({ theme: 'science-technology' })));
    const slots = events.filter((event) => event.type === 'slot');
    expect(slots.map((event) => event.slot)).toEqual([0, 1, 2, 3, 4]);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('passes on artwork hints for the right slot before the card itself', async () => {
    sampleMixedRarities();
    artworkHints.value = true;
    const events = await allEvents(await POST(streamPost({ theme: 'science-technology' })));
    const art = events.filter((event) => event.type === 'art');
    expect(art.map((event) => event.slot)).toEqual([0, 1, 2, 3, 4]);
    const firstSlot = events.findIndex((event) => event.type === 'slot');
    expect(events.findIndex((event) => event.type === 'art')).toBeLessThan(firstSlot);
    expect(art[0]).toMatchObject({
      imageUrl: expect.stringContaining('https://example.test/hint-'),
    });
  });

  it('replaces an article that cannot become a card with a fresh draw in the same slot', async () => {
    const rarityOf = sampleMixedRarities();
    const base = mocks.resolveCard.getMockImplementation()!;
    mocks.resolveCard.mockImplementation(async (wikiTitle: string, views: number) =>
      wikiTitle === 'Article 2'
        ? ({ kind: 'not_found', title: wikiTitle } as never)
        : base(wikiTitle, views),
    );
    const events = await allEvents(await POST(streamPost({ theme: 'science-technology' })));
    const slots = events.filter((event) => event.type === 'slot') as unknown as Array<{
      slot: number;
      card: { wikiTitle: string };
    }>;
    expect(slots.map((slot) => slot.slot)).toEqual([0, 1, 2, 3, 4]);
    const titles = slots.map((slot) => slot.card.wikiTitle);
    expect(titles).not.toContain('Article 2');
    expect(titles).toContain('Article 6');
    expect(rarityOf.has('Article 6')).toBe(true);
    expect(mocks.sampleThemedArticle).toHaveBeenCalledTimes(6);
    expect(events.at(-1)?.type).toBe('done');
  });

  it('answers 402 as ordinary JSON, before any card work, when coins are short', async () => {
    sampleMixedRarities();
    mocks.findUser.mockResolvedValue({ coins: 0 });
    const response = await POST(streamPost({ theme: 'science-technology' }));
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({ required: expect.any(Number) });
    expect(mocks.sampleThemedArticle).not.toHaveBeenCalled();
    expect(mocks.resolveCard).not.toHaveBeenCalled();
  });

  it('ends with an error event and no purchase when the coins are gone at commit time', async () => {
    sampleMixedRarities();
    mocks.debit.mockResolvedValue({ count: 0 });
    const events = await allEvents(await POST(streamPost({ theme: 'science-technology' })));
    expect(events.at(-1)).toMatchObject({ type: 'error', status: 402 });
    expect(events.some((event) => event.type === 'done')).toBe(false);
    expect(mocks.createCopies).not.toHaveBeenCalled();
  });

  it('ends with an error event and charges nothing when building the cards fails', async () => {
    sampleMixedRarities();
    mocks.resolveCard.mockRejectedValue(new Error('Wikipedia is down'));
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const events = await allEvents(await POST(streamPost({ theme: 'science-technology' })));
    errorLog.mockRestore();
    expect(events.at(-1)).toMatchObject({ type: 'error', status: 500 });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('reports a pool that runs dry while replacing as too small, without charging', async () => {
    let sample = 0;
    mocks.themedCounts.mockResolvedValue({ COMMON: 100 });
    mocks.sampleThemedArticle.mockImplementation(async () => {
      sample += 1;
      // Only five distinct articles exist; further draws repeat them.
      const n = ((sample - 1) % 5) + 1;
      return {
        pageId: n,
        wikiTitle: `Article ${n}`,
        views: 100,
        articleBytes: 1000,
        rarity: 'COMMON',
        themeRank: n - 1,
        sourceRank: n - 1,
      };
    });
    mocks.resolveCard.mockImplementation(async (wikiTitle: string) =>
      wikiTitle === 'Article 3'
        ? ({ kind: 'not_found', title: wikiTitle } as never)
        : (resolved(wikiTitle, 'COMMON') as never),
    );
    const events = await allEvents(await POST(streamPost({ theme: 'science-technology' })));
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      status: 409,
      code: 'THEME_POOL_TOO_SMALL',
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('keeps the one-shot JSON answer for callers that do not ask for a stream', async () => {
    sampleMixedRarities();
    const response = await POST(post({ theme: 'science-technology' }));
    expect(response.status).toBe(201);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await response.json();
    expect(body.slots).toHaveLength(5);
    expect(
      body.slots.every((slot: { card: { userCardId?: string } }) => slot.card.userCardId),
    ).toBe(true);
  });
});
