/**
 * lib/server/wiki-card-resolver.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for on-demand minting: cache hits never touch Wikipedia,
 * misses build/persist/warm, and bad titles, missing articles,
 * ineligible pages and imageless articles resolve to typed outcomes.
 *
 * Prisma, Wikipedia and the quiz cache are mocked - the pipeline shape
 * (lookup → profile → upsert → warm) is what this pins. Like
 * `server/crafting.ts`, this module skips the `server-only` marker so
 * tests can import it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import type * as wikipedia from '@/lib/wikipedia';
import {
  getCardProfile,
  getCardProfiles,
  getImageFileCategories,
  IneligibleArticleError,
  searchWikipediaTitles,
  WikipediaNotFoundError,
} from '@/lib/wikipedia';
import { getCachedQuiz } from './battles';
import { getOrCreateWikiCard, getOrCreateWikiCards, persistProfile } from './wiki-card-resolver';

vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn() } },
}));
vi.mock('@/lib/wikipedia', async (importOriginal) => ({
  ...((await importOriginal()) as typeof wikipedia),
  getCardProfile: vi.fn(),
  getCardProfiles: vi.fn(),
  getImageFileCategories: vi.fn(),
  searchWikipediaTitles: vi.fn(),
}));
vi.mock('./battles', () => ({ getCachedQuiz: vi.fn() }));

const mockedFind = vi.mocked(prisma.card.findUnique);
const mockedUpsert = vi.mocked(prisma.card.upsert);
const mockedFindMany = vi.mocked(prisma.card.findMany);
const mockedProfiles = vi.mocked(getCardProfiles);
const mockedProfile = vi.mocked(getCardProfile);
const mockedImageCategories = vi.mocked(getImageFileCategories);
const mockedSearch = vi.mocked(searchWikipediaTitles);
const mockedWarm = vi.mocked(getCachedQuiz);

const STORED_ROW = {
  id: 'card-1',
  wikiTitle: 'Ada Lovelace',
  displayTitle: 'Ada Lovelace',
  snippet: 'English mathematician and writer.',
  imageUrl: 'https://example.com/ada.jpg',
  customImageUrl: null,
  pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
  rarity: 'RARE',
  atk: 80,
  def: 127,
  pageviews: 12400,
  categories: ['Computer scientists'],
  isSensitive: false,
};

const PROFILE = {
  wikiTitle: 'Ada Lovelace',
  displayTitle: 'Ada Lovelace',
  description: 'English mathematician and writer.',
  extract: 'Ada Lovelace…',
  imageUrl: 'https://example.com/ada.jpg',
  thumbnailUrl: 'https://example.com/ada-thumb.jpg',
  customImageUrl: null,
  isCustomArtwork: false,
  pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
  wikibaseItem: 'Q7259',
  atk: 80,
  def: 127,
  rarity: 'RARE',
  rarityLabel: 'Rare',
  raritySlug: 'rare',
  power: 232,
  pageviews: 12400,
  pageviewWindow: { days: 30, startDate: '', endDate: '' },
  categories: ['Computer scientists'],
  metrics: {},
  stats: {},
  degraded: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedSearch.mockResolvedValue([]);
  mockedImageCategories.mockResolvedValue([]);
});

describe('a Wikipedia summary that did not arrive', () => {
  const blank = { ...PROFILE, description: '', extract: '', degraded: ['summary'] };
  it('never starts a card blank', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockResolvedValue(blank as never);
    await expect(getOrCreateWikiCard('Ada Lovelace')).rejects.toThrow('no summary');
    expect(mockedUpsert).not.toHaveBeenCalled();
  });
  it('keeps the text and picture a stored card already has', async () => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    await persistProfile(blank as never, { warmQuiz: false });
    const { update } = mockedUpsert.mock.calls[0]![0];
    for (const field of ['snippet', 'extract', 'imageUrl', 'displayTitle', 'isSensitive'])
      expect(update).not.toHaveProperty(field);
    expect(update).toHaveProperty('atk');
  });
});

describe('a lookup that failed', () => {
  const stored = async (profile: object, fileCategories: string[]) => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    await persistProfile({ ...PROFILE, ...profile } as never, { warmQuiz: false, fileCategories });
    return mockedUpsert.mock.calls.at(-1)![0].update;
  };

  it('keeps the stored picture and its blur when the picture categories are missing', async () => {
    const update = await stored({}, []);
    expect(update).not.toHaveProperty('isSensitive');
    expect(update).not.toHaveProperty('imageUrl');
    expect(await stored({}, ['CC-BY-SA-2.0'])).toMatchObject({ isSensitive: false });
  });

  it('keeps the last quality score when a new one could not be read', async () => {
    const update = await stored({ degraded: ['quality'] }, ['CC-BY-SA-2.0']);
    for (const field of ['qScore', 'qualitySource', 'def'])
      expect(update).not.toHaveProperty(field);
    expect(update).toHaveProperty('atk');
  });
});

describe('getOrCreateWikiCard', () => {
  it('returns stored cards without touching Wikipedia', async () => {
    mockedFind.mockResolvedValue(STORED_ROW as never);
    const result = await getOrCreateWikiCard('Ada Lovelace');
    expect(result).toEqual({
      kind: 'ok',
      card: expect.objectContaining({ id: 'card-1', wikiTitle: 'Ada Lovelace' }),
      created: false,
    });
    expect(mockedProfile).not.toHaveBeenCalled();
    expect(mockedUpsert).not.toHaveBeenCalled();
    expect(mockedWarm).not.toHaveBeenCalled();
  });

  it('normalises slugs before the lookup', async () => {
    mockedFind.mockResolvedValue(STORED_ROW as never);
    await getOrCreateWikiCard('ada_lovelace');
    expect(mockedFind).toHaveBeenCalledWith({ where: { wikiTitle: 'Ada lovelace' } });
  });

  it('rejects blank and abusive titles without I/O', async () => {
    expect(await getOrCreateWikiCard('   ')).toEqual({ kind: 'bad_title' });
    expect(await getOrCreateWikiCard('x'.repeat(201))).toEqual({ kind: 'bad_title' });
    expect(await getOrCreateWikiCard('Special:Random')).toEqual({ kind: 'bad_title' });
    expect(await getOrCreateWikiCard('File:Example.jpg')).toEqual({ kind: 'bad_title' });
    expect(mockedFind).not.toHaveBeenCalled();
  });

  it('mints, persists and warms the quiz on a miss', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockResolvedValue(PROFILE as never);
    mockedUpsert.mockResolvedValue({ ...STORED_ROW, id: 'card-9' } as never);

    const result = await getOrCreateWikiCard('Ada Lovelace');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.created).toBe(true);
    expect(result.card.id).toBe('card-9');
    expect(mockedUpsert).toHaveBeenCalledOnce();
    // The article lead persists with the one-liner for card bodies.
    const upsertArgs = mockedUpsert.mock.calls[0]?.[0] as unknown as {
      create: { snippet: string; extract: string };
    };
    expect(upsertArgs.create.snippet).toBe('English mathematician and writer.');
    expect(upsertArgs.create.extract).toBe('Ada Lovelace…');
    // The quiz warms from the stored row so the minted card plays instantly.
    expect(mockedWarm).toHaveBeenCalledOnce();
    const [quizCard, count] = mockedWarm.mock.calls[0] as unknown as [
      Record<string, unknown>,
      number,
    ];
    expect(quizCard).toEqual(expect.objectContaining({ id: 'card-9', atk: 80 }));
    expect(count).toBe(2);
    // Minting a card must not queue paid trivia generation.
    expect(mockedWarm.mock.calls[0]?.[4]).toEqual({ requestTrivia: false });
  });

  it('reuses the stored row when the canonical title already exists', async () => {
    mockedFind.mockResolvedValueOnce(null).mockResolvedValueOnce(STORED_ROW as never);
    mockedProfile.mockResolvedValue(PROFILE as never);
    const result = await getOrCreateWikiCard('Ada L.');
    expect(result).toEqual(expect.objectContaining({ kind: 'ok', created: false }));
    expect(mockedUpsert).not.toHaveBeenCalled();
  });

  it('maps missing articles to not_found (even after live-search recovery)', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockRejectedValue(new WikipediaNotFoundError('Nope'));
    mockedSearch.mockResolvedValue([]);
    expect(await getOrCreateWikiCard('Nope')).toEqual({ kind: 'not_found', title: 'Nope' });

    mockedSearch.mockResolvedValue([{ title: 'Nope (film)', description: '', url: '' }]);
    mockedProfile
      .mockRejectedValueOnce(new WikipediaNotFoundError('Nope'))
      .mockRejectedValueOnce(new WikipediaNotFoundError('Nope (film)'));
    expect(await getOrCreateWikiCard('Nope')).toEqual({ kind: 'not_found', title: 'Nope' });
  });

  it('recovers through the top live-search hit', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile
      .mockRejectedValueOnce(new WikipediaNotFoundError('Ada lovelace'))
      .mockResolvedValueOnce(PROFILE as never);
    mockedSearch.mockResolvedValue([{ title: 'Ada Lovelace', description: '', url: '' }]);
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    const result = await getOrCreateWikiCard('ada lovelace');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.created).toBe(true);
  });

  it('maps disambiguations and stubs to ineligible with the reason', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockRejectedValue(new IneligibleArticleError('Mercury', 'disambiguation'));
    expect(await getOrCreateWikiCard('Mercury')).toEqual({
      kind: 'ineligible',
      title: 'Mercury',
      reason: 'disambiguation',
    });
    expect(mockedUpsert).not.toHaveBeenCalled();
  });

  it('mints imageless articles anyway (null art, never a failure)', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockResolvedValue({ ...PROFILE, imageUrl: null, thumbnailUrl: null } as never);
    mockedUpsert.mockResolvedValue({ ...STORED_ROW, id: 'card-7', imageUrl: null } as never);
    const result = await getOrCreateWikiCard('Ada Lovelace');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.card.imageUrl).toBeNull();
  });

  it('flags the mint when the image file categories are sensitive', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockResolvedValue({
      ...PROFILE,
      pageImageFileName: 'Muse-statue.jpg',
    } as never);
    mockedImageCategories.mockResolvedValue(['Nude art', 'Marble sculptures']);
    mockedUpsert.mockResolvedValue({ ...STORED_ROW, id: 'card-10' } as never);
    const result = await getOrCreateWikiCard('Muse Statue');
    expect(result.kind).toBe('ok');
    expect(mockedImageCategories).toHaveBeenCalledWith(
      expect.objectContaining({ pageImageFileName: 'Muse-statue.jpg' }),
    );
    expect(mockedUpsert).toHaveBeenCalledOnce();
    const upsertArgs = mockedUpsert.mock.calls[0]?.[0] as unknown as {
      create: { isSensitive: boolean };
      update: { isSensitive: boolean };
    };
    expect(upsertArgs.create.isSensitive).toBe(true);
    expect(upsertArgs.update.isSensitive).toBe(true);
  });

  it('mints clean when the image file categories are benign', async () => {
    mockedFind.mockResolvedValue(null);
    mockedProfile.mockResolvedValue({
      ...PROFILE,
      pageImageFileName: 'Ada-bust.jpg',
    } as never);
    mockedImageCategories.mockResolvedValue(['Busts in Berlin', 'Self-published work']);
    mockedUpsert.mockResolvedValue({ ...STORED_ROW, id: 'card-11' } as never);
    const result = await getOrCreateWikiCard('Ada Bust');
    expect(result.kind).toBe('ok');
    const upsertArgs = mockedUpsert.mock.calls[0]?.[0] as unknown as {
      create: { isSensitive: boolean };
    };
    expect(upsertArgs.create.isSensitive).toBe(false);
  });
});

describe('persistProfile', () => {
  it('uses the article lead as a short card summary when Wikipedia has no description', async () => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    await persistProfile({ ...PROFILE, description: '' } as never);
    const upsertArgs = mockedUpsert.mock.calls[0]?.[0] as unknown as {
      create: { snippet: string; extract: string };
    };
    expect(upsertArgs.create.snippet).toBe('Ada Lovelace…');
    expect(upsertArgs.create.extract).toBe('Ada Lovelace…');
  });

  it('uses file categories fetched for the whole batch instead of looking them up again', async () => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    mockedImageCategories.mockClear();
    await persistProfile({ ...PROFILE, pageImageFileName: 'Ada-nude.jpg' } as never, {
      fileCategories: ['Nude art', 'Marble sculptures'],
    });
    expect(mockedImageCategories).not.toHaveBeenCalled();
    const upsertArgs = mockedUpsert.mock.calls.at(-1)?.[0] as unknown as {
      create: { isSensitive: boolean };
    };
    expect(upsertArgs.create.isSensitive).toBe(true);
  });

  it('uses image categories carried on the profile when no batch result is passed', async () => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    mockedImageCategories.mockClear();
    await persistProfile({
      ...PROFILE,
      pageImageFileName: 'Ada-nude.jpg',
      imageFileCategories: ['Nude art', 'Marble sculptures'],
    } as never);
    expect(mockedImageCategories).not.toHaveBeenCalled();
    const upsertArgs = mockedUpsert.mock.calls.at(-1)?.[0] as unknown as {
      create: { isSensitive: boolean };
    };
    expect(upsertArgs.create.isSensitive).toBe(true);
  });

  it('stores no picture for a photo filed under undressed minors', async () => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    await persistProfile(PROFILE as never, { fileCategories: ['Topless girls'], warmQuiz: false });
    const call = mockedUpsert.mock.calls.at(-1)![0];
    expect(call.create.imageUrl).toBeNull();
    expect(call.update.imageUrl).toBeNull();
  });

  it('skips the quiz warm-up when a bulk import asks it to', async () => {
    mockedUpsert.mockResolvedValue(STORED_ROW as never);
    mockedWarm.mockClear();
    await persistProfile(PROFILE as never, { fileCategories: [], warmQuiz: false });
    expect(mockedUpsert).toHaveBeenCalled();
    expect(mockedWarm).not.toHaveBeenCalled();
    await persistProfile(PROFILE as never, { fileCategories: [] });
    expect(mockedWarm).toHaveBeenCalledTimes(1);
  });
});

describe('getOrCreateWikiCards', () => {
  const row = (wikiTitle: string, id = `id-${wikiTitle}`) => ({ ...STORED_ROW, id, wikiTitle });
  const profile = (wikiTitle: string) => ({
    ...PROFILE,
    wikiTitle,
    imageFileCategories: [] as string[],
  });

  beforeEach(() => {
    mockedFindMany.mockResolvedValue([] as never);
    mockedUpsert.mockImplementation((async (args: { create: { wikiTitle: string } }) =>
      row(args.create.wikiTitle, `new-${args.create.wikiTitle}`)) as never);
  });

  it('returns stored cards with one query and never calls Wikipedia', async () => {
    mockedFindMany.mockResolvedValueOnce([row('Beta'), row('Alpha')] as never);
    const results = await getOrCreateWikiCards([{ title: 'Alpha' }, { title: 'Beta' }]);
    expect(
      results.map((result) => (result.kind === 'ok' ? result.card.wikiTitle : result.kind)),
    ).toEqual(['Alpha', 'Beta']);
    expect(results.every((result) => result.kind === 'ok' && !result.created)).toBe(true);
    expect(mockedFindMany).toHaveBeenCalledTimes(1);
    expect(mockedProfiles).not.toHaveBeenCalled();
    expect(mockedUpsert).not.toHaveBeenCalled();
  });

  it('builds only the missing cards, together, and keeps the input order', async () => {
    mockedFindMany.mockResolvedValueOnce([row('Stored')] as never);
    mockedProfiles.mockResolvedValueOnce([profile('New One'), profile('New Two')] as never);
    const results = await getOrCreateWikiCards([
      { title: 'New One', views: 120 },
      { title: 'Stored', views: 5 },
      { title: 'New Two' },
    ]);
    expect(mockedProfiles).toHaveBeenCalledTimes(1);
    expect(mockedProfiles).toHaveBeenCalledWith(
      ['New One', 'New Two'],
      expect.objectContaining({
        batchSummary: true,
        withImageFileCategories: true,
        prefetchRevisions: true,
        // Only the title that came with index views skips the pageviews request.
        knownPageviews: new Map([['New One', 120]]),
      }),
    );
    expect(results).toEqual([
      { kind: 'ok', card: expect.objectContaining({ id: 'new-New One' }), created: true },
      { kind: 'ok', card: expect.objectContaining({ id: 'id-Stored' }), created: false },
      { kind: 'ok', card: expect.objectContaining({ id: 'new-New Two' }), created: true },
    ]);
    expect(mockedUpsert).toHaveBeenCalledTimes(2);
    // Image screening came with the batch, so no per-card lookup happens while saving.
    expect(mockedImageCategories).not.toHaveBeenCalled();
  });

  it('reports unbuildable and invalid titles without failing the rest', async () => {
    mockedProfiles.mockResolvedValueOnce([null, profile('Fine')] as never);
    const results = await getOrCreateWikiCards([
      { title: 'Gone' },
      { title: 'Special:Random' },
      { title: 'Fine' },
    ]);
    expect(results.map((result) => result.kind)).toEqual(['not_found', 'bad_title', 'ok']);
    expect(mockedProfiles).toHaveBeenCalledWith(['Gone', 'Fine'], expect.anything());
    expect(mockedUpsert).toHaveBeenCalledTimes(1);
  });

  it('returns the stored card when a requested title redirects to it', async () => {
    mockedFind.mockResolvedValueOnce(row('Canonical Title') as never);
    mockedProfiles.mockResolvedValueOnce([profile('Canonical Title')] as never);
    const [result] = await getOrCreateWikiCards([{ title: 'Alias title' }]);
    expect(result).toEqual({
      kind: 'ok',
      card: expect.objectContaining({ id: 'id-Canonical Title' }),
      created: false,
    });
    expect(mockedFind).toHaveBeenCalledWith({ where: { wikiTitle: 'Canonical Title' } });
    expect(mockedUpsert).not.toHaveBeenCalled();
  });

  it('treats a batch where no title exists as each one missing', async () => {
    mockedProfiles.mockRejectedValueOnce(new WikipediaNotFoundError('Ghost A, Ghost B'));
    const results = await getOrCreateWikiCards([{ title: 'Ghost A' }, { title: 'Ghost B' }]);
    expect(results.map((result) => result.kind)).toEqual(['not_found', 'not_found']);
  });

  it('lets a genuine upstream failure propagate', async () => {
    mockedProfiles.mockRejectedValueOnce(new Error('Wikipedia is down'));
    await expect(getOrCreateWikiCards([{ title: 'Anything' }])).rejects.toThrow(
      'Wikipedia is down',
    );
    expect(mockedUpsert).not.toHaveBeenCalled();
  });

  it('does nothing for an empty or entirely invalid request', async () => {
    expect(await getOrCreateWikiCards([])).toEqual([]);
    expect(await getOrCreateWikiCards([{ title: '' }])).toEqual([{ kind: 'bad_title' }]);
    expect(mockedFindMany).not.toHaveBeenCalled();
  });
});

describe('getOrCreateWikiCards progress', () => {
  const row = (wikiTitle: string, id = `id-${wikiTitle}`) => ({ ...STORED_ROW, id, wikiTitle });
  const profile = (wikiTitle: string) => ({
    ...PROFILE,
    wikiTitle,
    imageFileCategories: [] as string[],
  });
  type Hints = {
    onProfile?: (index: number, profile: unknown) => void;
    onMetrics?: (index: number, metrics: unknown) => void;
  };

  beforeEach(() => {
    mockedFindMany.mockResolvedValue([] as never);
    mockedFind.mockResolvedValue(null as never);
    mockedUpsert.mockImplementation((async (args: { create: { wikiTitle: string } }) =>
      row(args.create.wikiTitle, `new-${args.create.wikiTitle}`)) as never);
  });

  it('reports stored cards at once and each new card as soon as it is built', async () => {
    mockedFindMany.mockResolvedValueOnce([row('Stored')] as never);
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    mockedProfiles.mockImplementationOnce((async (_titles: string[], hints: Hints) => {
      // The second card finishes first; the first one only after the gate opens.
      hints.onProfile?.(1, profile('Quick'));
      await gate;
      hints.onProfile?.(0, profile('Slow'));
      return [profile('Slow'), profile('Quick')];
    }) as never);
    const running = getOrCreateWikiCards(
      [{ title: 'Slow' }, { title: 'Stored' }, { title: 'Quick' }],
      { onResult: (position, result) => events.push(`${position}:${result.kind}`) },
    );
    await vi.waitFor(() => expect(events).toEqual(['1:ok', '2:ok']));
    release();
    const results = await running;
    expect(events).toEqual(['1:ok', '2:ok', '0:ok']);
    expect(
      results.map((result) => (result.kind === 'ok' ? result.card.wikiTitle : result.kind)),
    ).toEqual(['Slow', 'Stored', 'Quick']);
    // Reported once each, and saved once each, even though the list is returned too.
    expect(mockedUpsert).toHaveBeenCalledTimes(2);
  });

  it('passes on the artwork a new card will show before the card is complete', async () => {
    const art: Array<[number, string]> = [];
    mockedProfiles.mockImplementationOnce((async (_titles: string[], hints: Hints) => {
      hints.onMetrics?.(0, {
        batchedSummary: {
          thumbnailUrl:
            'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Early.jpg/330px-Early.jpg',
        },
      });
      hints.onMetrics?.(1, { batchedSummary: { thumbnailUrl: null } });
      hints.onMetrics?.(2, undefined);
      return [profile('With Art'), profile('No Art'), null];
    }) as never);
    await getOrCreateWikiCards(
      [
        { title: 'Stored first' },
        { title: 'With Art' },
        { title: 'No Art' },
        { title: 'Gone' },
      ].slice(1),
      { onArtwork: (position, url) => art.push([position, url]) },
    );
    expect(art).toEqual([
      [0, 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Early.jpg/330px-Early.jpg'],
    ]);
  });

  it('reports invalid and unbuildable titles too, and rethrows a failed save', async () => {
    const events: string[] = [];
    mockedProfiles.mockResolvedValueOnce([null] as never);
    await getOrCreateWikiCards([{ title: '' }, { title: 'Gone' }], {
      onResult: (position, result) => events.push(`${position}:${result.kind}`),
    });
    expect(events).toEqual(['0:bad_title', '1:not_found']);

    mockedProfiles.mockResolvedValueOnce([profile('Unsaveable')] as never);
    mockedUpsert.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(getOrCreateWikiCards([{ title: 'Unsaveable' }])).rejects.toThrow(
      'database unavailable',
    );
  });
});
