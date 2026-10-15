// @vitest-environment jsdom
/**
 * components/catalog-view.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for catalogue paging: the first page renders with a
 * "Show more" action while cards remain, and paging appends (never
 * replaces) the grid.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CatalogView } from './catalog-view';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getCatalogue: vi.fn(),
  getCatalogueSourceStats: vi.fn(),
  getCardSummary: vi.fn(async () => ({ id: '', extract: '' })),
  discoverCard: vi.fn(),
  toDisplayCard: (card: Record<string, unknown>) => ({
    ...card,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  }),
}));

import {
  discoverCard,
  getCatalogue,
  getCatalogueSourceStats,
  type PurchasedCard,
} from '@/lib/api-client';

const mockedCatalogue = vi.mocked(getCatalogue);
const mockedDiscover = vi.mocked(discoverCard);

function catalogueCard(id: string, title: string): PurchasedCard {
  return {
    id,
    wikiTitle: title,
    displayTitle: title,
    snippet: `${title} summary`,
    imageUrl: null,
    pageUrl: `https://en.wikipedia.org/wiki/${title}`,
    rarity: 'COMMON',
    rarityLabel: 'Common',
    raritySlug: 'common',
    atk: 10,
    def: 10,
    power: 25,
    pageviews: 100,
    categories: [],
  };
}

const EMPTY_BOARD = {
  cards: [],
  totalCount: 0,
  returnedCount: 0,
  countByRarity: {},
  suggestions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCatalogueSourceStats).mockResolvedValue({ articleCount: 7_123_456 });
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('CatalogView paging', () => {
  it('shows full indexed rarity populations without confusing them with minted totals', async () => {
    vi.mocked(getCatalogueSourceStats).mockResolvedValue({
      articleCount: 7_123_456,
      index: {
        eligibleArticles: 6_801_873,
        windowStart: '2026-09-01',
        windowEnd: '2026-09-30',
        countByRarity: {
          COMMON: 4_000_000,
          PC: 1_000_000,
          RARE: 700_000,
          SUPER_RARE: 250_000,
          ULTRA_RARE: 47_000,
          LEGENDARY: 3000,
        },
      },
    });
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      catalogueCount: 2246,
      countByRarity: { LEGENDARY: 8 },
    });
    render(<CatalogView />);
    expect(await screen.findByText('3,000')).toBeTruthy();
    expect(screen.getByText('6,801,873 eligible articles indexed by rarity.')).toBeTruthy();
    expect(await screen.findByText('2,246')).toBeTruthy();
    expect(
      screen.getByText(/Source rarity counts use human pageviews from 2026-09-01/),
    ).toBeTruthy();
  });
  it('distinguishes the full Wikipedia library from minted catalog cards', async () => {
    mockedCatalogue.mockResolvedValue({ ...EMPTY_BOARD, catalogueCount: 2246 });
    render(<CatalogView />);
    expect(await screen.findByText('7,123,456')).toBeTruthy();
    expect(screen.getByText('English Wikipedia articles to explore')).toBeTruthy();
    expect(await screen.findByText('2,246')).toBeTruthy();
    expect(screen.getByText('Cards in catalog')).toBeTruthy();
  });

  it('keeps browsing available when Wikipedia statistics fail', async () => {
    vi.mocked(getCatalogueSourceStats).mockRejectedValue(new Error('Upstream unavailable'));
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      cards: [catalogueCard('c-1', 'Ada Lovelace')],
      totalCount: 1,
      returnedCount: 1,
    });
    render(<CatalogView />);
    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
    expect(screen.queryByText('English Wikipedia articles to explore')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('offers more while cards remain and appends the next page', async () => {
    mockedCatalogue
      .mockResolvedValueOnce({
        ...EMPTY_BOARD,
        cards: [catalogueCard('c-1', 'Ada Lovelace')],
        totalCount: 2,
        returnedCount: 1,
      })
      .mockResolvedValueOnce({
        ...EMPTY_BOARD,
        cards: [catalogueCard('c-2', 'Grace Hopper')],
        totalCount: 2,
        returnedCount: 1,
      });

    render(<CatalogView />);
    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();

    const more = await screen.findByRole('button', { name: /show more \(1 remaining\)/i });
    fireEvent.click(more);

    expect(await screen.findByText('Grace Hopper')).toBeTruthy();
    // First page survives: paging appends, never replaces.
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
    expect(mockedCatalogue).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 1, limit: 60 }),
    );
    // No more to fetch: the action stands down.
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });

  it('stands down when the first page covers the catalogue', async () => {
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      cards: [catalogueCard('c-1', 'Ada Lovelace')],
      totalCount: 1,
      returnedCount: 1,
    });
    render(<CatalogView />);
    await screen.findByText('Ada Lovelace');
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });
});

describe('CatalogView discovery', () => {
  it('badges live titles and mints the card into the details view', async () => {
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      cards: [],
      totalCount: 0,
      returnedCount: 0,
      suggestions: [{ title: 'Ada Lovelace', description: 'Mathematician', url: 'https://x' }],
    });
    mockedDiscover.mockResolvedValue({
      card: catalogueCard('c-9', 'Ada Lovelace'),
      created: true,
    });
    render(<CatalogView />);
    expect(await screen.findByText('Discover cards')).toBeTruthy();

    fireEvent.click(await screen.findByRole('button', { name: /discover this wikipedia card/i }));
    expect(mockedDiscover).toHaveBeenCalledWith('Ada Lovelace');
    // The minted card opens for inspection.
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});
