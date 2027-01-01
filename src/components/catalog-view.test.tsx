// @vitest-environment jsdom
/**
 * components/catalog-view.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for catalogue paging: the first page renders with a
 * "Show more" action while cards remain, and paging appends (never
 * replaces) the grid.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CATALOG_STATE } from '@/lib/catalog-url-state';

import { CatalogView } from './catalog-view';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

const auth = vi.hoisted(() => ({ signedIn: false }));
vi.mock('next-auth/react', () => ({
  useSession: () =>
    auth.signedIn
      ? { data: { user: { id: 'viewer' } }, status: 'authenticated' }
      : { data: null, status: 'unauthenticated' },
}));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getCatalogue: vi.fn(),
  getCatalogueSourceStats: vi.fn(),
  getCardSummary: vi.fn(async () => ({ id: '', extract: '' })),
  articleLeads: { list: () => () => undefined, read: vi.fn(async () => '') },
  discoverCard: vi.fn(),
  getOwnedTitles: vi.fn(async () => ({ owned: [] })),
  unwantWishlistBulk: vi.fn(),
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
  unwantWishlistBulk,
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
  auth.signedIn = false;
  vi.mocked(getCatalogueSourceStats).mockResolvedValue({ articleCount: 7_123_456 });
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('CatalogView paging', () => {
  it('shows matching counts rather than overriding them with the global index', async () => {
    vi.mocked(getCatalogueSourceStats).mockResolvedValue({ articleCount: 7_123_456 });
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      catalogueCount: 2246,
      totalCount: 3,
      countByRarity: { LEGENDARY: 2, RARE: 1 },
    });
    render(<CatalogView />);
    expect(await screen.findByText('3 cards found')).toBeTruthy();
    const cardSize = screen.getByRole('group', { name: 'Card size' });
    const rarity = screen.getByRole('group', { name: 'Rarity filter' });
    expect(rarity.closest('#catalog-filter-row')?.contains(cardSize)).toBe(true);
    expect(screen.queryByText('2,246')).toBeNull();
    expect(screen.queryByText('7,123,456')).toBeNull();
    // Signed out here: the wishlist chip is a visible sign-in link.
    const wishlist = screen.getByRole('link', { name: 'Sign in for your wishlist' });
    expect(
      wishlist
        .closest('[aria-label="Catalog filters"]')
        ?.querySelector('[aria-label="Rarity filter"]'),
    ).toBeTruthy();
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
  it('opens on the card a site search or link asked for', async () => {
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      cards: [catalogueCard('c-1', 'Violin')],
      totalCount: 1,
      returnedCount: 1,
    });
    render(<CatalogView initialQuery="Violin" />);
    expect(await screen.findByText('Violin')).toBeTruthy();
    expect(mockedCatalogue).toHaveBeenCalledWith(expect.objectContaining({ q: 'Violin' }));
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('Violin');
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

  it('keeps the search typed while the card was being fetched', async () => {
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      suggestions: [{ title: 'Ada Lovelace', description: 'Mathematician', url: 'https://x' }],
    });
    let arrive = (_: Awaited<ReturnType<typeof discoverCard>>) => {};
    mockedDiscover.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    render(<CatalogView />);
    fireEvent.click(await screen.findByRole('button', { name: /discover this wikipedia card/i }));

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the catalog' }), {
      target: { value: 'volcano' },
    });
    await waitFor(() =>
      expect(mockedCatalogue).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'volcano' })),
    );
    const before = mockedCatalogue.mock.calls.length;
    arrive({ card: catalogueCard('c-9', 'Ada Lovelace'), created: true });
    await waitFor(() => expect(mockedCatalogue.mock.calls.length).toBe(before + 1));
    expect(mockedCatalogue).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'volcano' }));
  });
});

describe('CatalogView wishlist bulk remove', () => {
  it('removes selected wishlist cards in one go', async () => {
    auth.signedIn = true;
    mockedCatalogue.mockResolvedValue({
      ...EMPTY_BOARD,
      cards: [catalogueCard('c1', 'Alpha'), catalogueCard('c2', 'Beta')],
      totalCount: 2,
      returnedCount: 2,
    });
    vi.mocked(unwantWishlistBulk).mockResolvedValue({ removed: 1 });
    render(<CatalogView initialState={{ ...DEFAULT_CATALOG_STATE, wishlist: true }} />);
    await screen.findByText('Alpha');

    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Beta' }));
    const bar = screen.getByRole('toolbar', { name: 'Wishlist selection' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove 1 card from your wishlist?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(unwantWishlistBulk).toHaveBeenCalledWith({ wikiTitles: ['Beta'] }));
    expect(await screen.findByText('Removed 1 card from your wishlist.')).toBeTruthy();
  });
});
