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
  getImageFileCategories,
  IneligibleArticleError,
  searchWikipediaTitles,
  WikipediaNotFoundError,
} from '@/lib/wikipedia';
import { getCachedQuiz } from './battles';
import { getOrCreateWikiCard, persistProfile } from './wiki-card-resolver';

vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findUnique: vi.fn(), upsert: vi.fn() } },
}));
vi.mock('@/lib/wikipedia', async (importOriginal) => ({
  ...((await importOriginal()) as typeof wikipedia),
  getCardProfile: vi.fn(),
  getImageFileCategories: vi.fn(),
  searchWikipediaTitles: vi.fn(),
}));
vi.mock('./battles', () => ({ getCachedQuiz: vi.fn() }));

const mockedFind = vi.mocked(prisma.card.findUnique);
const mockedUpsert = vi.mocked(prisma.card.upsert);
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
    expect(count).toBe(3);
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
});
