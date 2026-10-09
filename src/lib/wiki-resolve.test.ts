/**
 * lib/wiki-resolve.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for on-demand resolution: cache hits skip Wikipedia, misses
 * mint and persist, unknown/ineligible titles map cleanly, and the
 * discover helpers (query validation, opensearch parsing, <5 gate).
 */

import { describe, expect, it, vi } from 'vitest';

import { IneligibleArticleError, WikipediaNotFoundError } from './wikipedia';
import {
  DISCOVER_RESULT_THRESHOLD,
  openSearchUrl,
  parseDiscoverQuery,
  parseOpenSearchResponse,
  resolveWikiCard,
  searchWikipediaTitles,
  shouldSuggestDiscover,
  type WikiResolveDeps,
} from './wiki-resolve';

function deps(overrides: Partial<WikiResolveDeps> = {}): WikiResolveDeps {
  return {
    findExisting: vi.fn().mockResolvedValue(null) as WikiResolveDeps['findExisting'],
    fetchProfile: vi.fn() as WikiResolveDeps['fetchProfile'],
    persist: vi.fn() as WikiResolveDeps['persist'],
    ...overrides,
  };
}

function mocked<D extends keyof WikiResolveDeps>(exterior: WikiResolveDeps, key: D) {
  return vi.mocked(exterior[key]);
}

const PROFILE = {
  wikiTitle: 'Ada Lovelace',
  displayTitle: 'Ada Lovelace',
} as never;

describe('resolveWikiCard', () => {
  it('rejects empty input without touching dependencies', async () => {
    const exterior = deps();
    expect(await resolveWikiCard(exterior, '   ')).toEqual({ status: 'invalid_title' });
    expect(await resolveWikiCard(exterior, null)).toEqual({ status: 'invalid_title' });
    expect(mocked(exterior, 'findExisting')).not.toHaveBeenCalled();
    expect(mocked(exterior, 'fetchProfile')).not.toHaveBeenCalled();
  });

  it('returns the stored card on a hit without hitting Wikipedia', async () => {
    const cached = { id: 'card-1', wikiTitle: 'Ada Lovelace' };
    const exterior = deps({ findExisting: vi.fn().mockResolvedValue(cached) });
    expect(await resolveWikiCard(exterior, 'ada lovelace')).toEqual({
      status: 'cached',
      card: cached,
    });
    expect(mocked(exterior, 'fetchProfile')).not.toHaveBeenCalled();
    expect(mocked(exterior, 'persist')).not.toHaveBeenCalled();
  });

  it('normalises slugs before the lookup (underscores, case)', async () => {
    const exterior = deps({
      findExisting: vi.fn().mockResolvedValue({ id: 'card-9', wikiTitle: 'Ada Lovelace' }),
    });
    await resolveWikiCard(exterior, 'ada_lovelace');
    // First-letter capitalised, underscores spaced: the stored form.
    expect(mocked(exterior, 'findExisting')).toHaveBeenCalledWith('Ada lovelace');
  });

  it('mints, persists and returns on a miss', async () => {
    const created = { id: 'card-2', wikiTitle: 'Ada Lovelace' };
    const exterior = deps({
      fetchProfile: vi.fn().mockResolvedValue(PROFILE),
      persist: vi.fn().mockResolvedValue(created),
    });
    expect(await resolveWikiCard(exterior, 'Ada Lovelace')).toEqual({
      status: 'created',
      card: created,
    });
    expect(mocked(exterior, 'persist')).toHaveBeenCalledWith(PROFILE);
  });

  it('maps unknown articles to not_found', async () => {
    const exterior = deps({
      fetchProfile: vi.fn().mockRejectedValue(new WikipediaNotFoundError('Nope')),
    });
    expect(await resolveWikiCard(exterior, 'Nope')).toEqual({
      status: 'not_found',
      title: 'Nope',
    });
    expect(mocked(exterior, 'persist')).not.toHaveBeenCalled();
  });

  it('maps uncardable articles to ineligible with the reason', async () => {
    const exterior = deps({
      fetchProfile: vi.fn().mockRejectedValue(new IneligibleArticleError('List', 'disambiguation')),
    });
    const outcome = await resolveWikiCard(exterior, 'List');
    expect(outcome).toEqual({ status: 'ineligible', title: 'List', reason: 'disambiguation' });
    expect(mocked(exterior, 'persist')).not.toHaveBeenCalled();
  });

  it('lets unexpected failures propagate', async () => {
    const exterior = deps({
      fetchProfile: vi.fn().mockRejectedValue(new Error('upstream is down')),
    });
    await expect(resolveWikiCard(exterior, 'Ada')).rejects.toThrow('upstream is down');
  });
});

describe('parseDiscoverQuery', () => {
  it('trims and bounds the query', () => {
    expect(parseDiscoverQuery('  ada  lovelace ')).toBe('ada lovelace');
    expect(parseDiscoverQuery('a')).toBeNull();
    expect(parseDiscoverQuery('')).toBeNull();
    expect(parseDiscoverQuery('x'.repeat(101))).toBeNull();
    expect(parseDiscoverQuery(null)).toBeNull();
  });
});

describe('shouldSuggestDiscover', () => {
  it('offers Wikipedia below five local hits', () => {
    expect(DISCOVER_RESULT_THRESHOLD).toBe(5);
    expect(shouldSuggestDiscover(0)).toBe(true);
    expect(shouldSuggestDiscover(4)).toBe(true);
    expect(shouldSuggestDiscover(5)).toBe(false);
    expect(shouldSuggestDiscover(200)).toBe(false);
  });
});

describe('openSearchUrl', () => {
  it('targets main-namespace opensearch', () => {
    const url = new URL(openSearchUrl('ada lovelace'));
    expect(url.hostname).toBe('en.wikipedia.org');
    expect(url.searchParams.get('action')).toBe('opensearch');
    expect(url.searchParams.get('namespace')).toBe('0');
    expect(url.searchParams.get('search')).toBe('ada lovelace');
  });
});

describe('parseOpenSearchResponse', () => {
  it('shapes suggestions and caps the list', () => {
    const payload = [
      'ada',
      ['Ada Lovelace', 'Ada', '', 42],
      ['Mathematician', 'x'],
      ['https://en.wikipedia.org/wiki/Ada_Lovelace', 'https://x'],
    ];
    expect(parseOpenSearchResponse(payload)).toEqual([
      {
        title: 'Ada Lovelace',
        description: 'Mathematician',
        url: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
      },
      { title: 'Ada', description: 'x', url: 'https://x' },
    ]);
  });

  it('degrades garbage to no suggestions', () => {
    expect(parseOpenSearchResponse(null)).toEqual([]);
    expect(parseOpenSearchResponse({})).toEqual([]);
    expect(parseOpenSearchResponse(['q', 'not-an-array', [], []])).toEqual([]);
  });
});

describe('searchWikipediaTitles', () => {
  it('fetches and parses suggestions', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['ada', ['Ada Lovelace'], ['Mathematician'], ['https://url']]),
    });
    await expect(searchWikipediaTitles('ada', fetchFn)).resolves.toEqual([
      { title: 'Ada Lovelace', description: 'Mathematician', url: 'https://url' },
    ]);
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain('en.wikipedia.org');
  });

  it('degrades upstream failures to an empty list', async () => {
    const down = vi.fn().mockResolvedValue({ ok: false, json: () => Promise.resolve(null) });
    await expect(searchWikipediaTitles('ada', down)).resolves.toEqual([]);
    const broken = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.reject(new Error('bad json')),
    });
    await expect(searchWikipediaTitles('ada', broken)).resolves.toEqual([]);
  });
});
