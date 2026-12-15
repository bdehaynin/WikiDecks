import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/wikipedia', () => ({
  WikipediaBudgetExceededError: class WikipediaBudgetExceededError extends Error {},
  fetchMediaWikiJson: vi.fn(),
  isPlausibleTitle: (title: string) => !title.startsWith('Category:'),
}));

import { fetchMediaWikiJson, WikipediaBudgetExceededError } from '@/lib/wikipedia';
import { themesToSeed, THEME_LOW_TIER_TARGET } from '@/lib/packs/theme-imports';
import {
  listCategoryArticles,
  seedRotatingThemeImports,
  takeQueuedThemeImports,
  type QueryClient,
} from './rotating-theme-imports';

const now = new Date('2026-12-16T12:00:00Z');
const [first] = themesToSeed(now);

interface ThemeState {
  built: boolean;
  lowTier: number;
  lastQueuedAt: Date | null;
  categories: string[];
}

let themes: Record<string, ThemeState>;
let cards: Set<string>;
let inserted: Array<{ slug: string; title: string; category: string }>;
const query = vi.fn();
const client = { query } as unknown as QueryClient;

beforeEach(() => {
  vi.clearAllMocks();
  themes = {};
  cards = new Set();
  inserted = [];
  query.mockImplementation(async (sql: string, values: unknown[] = []) => {
    const slug = values[0] as string;
    if (sql.includes('AS low_tier_cards')) {
      const theme = themes[slug];
      return {
        rows: [
          {
            built: theme?.built ?? false,
            low_tier_cards: String(theme?.lowTier ?? 0),
            last_queued_at: theme?.lastQueuedAt ?? null,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('GROUP BY category')) {
      const rows = (themes[slug]?.categories ?? []).map((category) => ({ category }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('UNION')) {
      const rows = (values[0] as string[])
        .filter((title) => cards.has(title))
        .map((title) => ({ title }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('INSERT INTO rotating_theme_import_queue')) {
      const [theme, titles, categories] = values as [string, string[], string[]];
      titles.forEach((title, at) =>
        inserted.push({ slug: theme, title, category: categories[at]! }),
      );
      return { rows: [], rowCount: titles.length };
    }
    return { rows: [], rowCount: 0 };
  });
});

describe('seedRotatingThemeImports', () => {
  it('queues the articles of a short theme’s categories that have no card', async () => {
    themes[first!.slug] = {
      built: true,
      lowTier: 2,
      lastQueuedAt: null,
      categories: ['Marvel Comics superheroes', 'DC Comics superheroes'],
    };
    cards = new Set(['Spider-Man']);
    const listMembers = vi.fn(async (category: string) =>
      category.startsWith('Marvel')
        ? ['Spider-Man', 'Sleepwalker (comics)', 'List of Marvel Comics characters']
        : ['Hourman', 'Sleepwalker (comics)'],
    );
    const results = await seedRotatingThemeImports(client, { now, listMembers });
    expect(listMembers).toHaveBeenCalledTimes(2);
    expect(inserted).toEqual([
      { slug: first!.slug, title: 'Sleepwalker (comics)', category: 'Marvel Comics superheroes' },
      { slug: first!.slug, title: 'Hourman', category: 'DC Comics superheroes' },
    ]);
    expect(results.find((entry) => entry.slug === first!.slug)).toEqual({
      slug: first!.slug,
      queued: 2,
    });
  });

  it('leaves full, recent and unbuilt themes alone', async () => {
    const [full, recent, unbuilt] = themesToSeed(now);
    themes[full!.slug] = {
      built: true,
      lowTier: THEME_LOW_TIER_TARGET,
      lastQueuedAt: null,
      categories: ['X'],
    };
    themes[recent!.slug] = {
      built: true,
      lowTier: 0,
      lastQueuedAt: new Date(now.getTime() - 60_000),
      categories: ['X'],
    };
    themes[unbuilt!.slug] = { built: false, lowTier: 0, lastQueuedAt: null, categories: ['X'] };
    const listMembers = vi.fn(async () => ['A']);
    const results = await seedRotatingThemeImports(client, { now, listMembers });
    expect(results.slice(0, 3).map((entry) => entry.skipped)).toEqual([
      'full',
      'recent',
      'not-built',
    ]);
    expect(inserted).toEqual([]);
  });

  it('skips a category that cannot be listed but stops when out of requests', async () => {
    themes[first!.slug] = {
      built: true,
      lowTier: 0,
      lastQueuedAt: null,
      categories: ['Broken', 'Working'],
    };
    const listMembers = vi.fn(async (category: string) => {
      if (category === 'Broken') throw new Error('HTTP 500');
      return ['Kept article'];
    });
    await seedRotatingThemeImports(client, { now, listMembers });
    expect(inserted.map((entry) => entry.title)).toEqual(['Kept article']);

    inserted = [];
    listMembers.mockImplementation(async () => {
      throw new WikipediaBudgetExceededError();
    });
    await expect(seedRotatingThemeImports(client, { now, listMembers })).rejects.toBeInstanceOf(
      WikipediaBudgetExceededError,
    );
    expect(inserted).toEqual([]);
  });
});

describe('listCategoryArticles', () => {
  it('lists one page of articles in the category', async () => {
    vi.mocked(fetchMediaWikiJson).mockResolvedValue({
      query: { categorymembers: [{ title: 'Tyrannosaurus' }, { title: 'Velociraptor' }] },
    });
    expect(await listCategoryArticles('Tyrannosaurids')).toEqual(['Tyrannosaurus', 'Velociraptor']);
    expect(vi.mocked(fetchMediaWikiJson).mock.calls[0]![0]).toMatchObject({
      list: 'categorymembers',
      cmtitle: 'Category:Tyrannosaurids',
      cmnamespace: '0',
      cmtype: 'page',
    });
  });
});

describe('takeQueuedThemeImports', () => {
  it('returns each picked title once', async () => {
    query.mockResolvedValueOnce({
      rows: [{ wiki_title: 'Hourman' }, { wiki_title: 'Hourman' }, { wiki_title: 'Sandman' }],
      rowCount: 3,
    });
    expect(await takeQueuedThemeImports(client, 10)).toEqual(['Hourman', 'Sandman']);
    expect(query.mock.calls[0]![1]).toEqual([10]);
  });

  it('asks for nothing when there is no room', async () => {
    expect(await takeQueuedThemeImports(client, 0)).toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });
});
