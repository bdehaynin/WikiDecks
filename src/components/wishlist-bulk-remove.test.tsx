// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CATALOG_STATE } from '@/lib/catalog-url-state';

import { IndexedCatalogView } from './indexed-catalog-view';

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: auth.signedIn ? { user: { id: 'viewer' } } : null }),
}));
vi.mock('@/lib/use-debounced-value', () => ({ useDebouncedValue: (value: string) => value }));
vi.mock('@/lib/api-client', () => ({
  discoverCard: vi.fn(),
  getCatalogue: vi.fn(),
  getOwnedTitles: vi.fn(async () => ({ owned: [] })),
  listWishlist: vi.fn(),
  unwantWishlistBulk: vi.fn(),
  request: async (url: string) => (await fetch(url)).json(),
  errorMessage: (error: Error) => error.message,
  toDisplayCard: (card: { wikiTitle: string }) => ({
    id: card.wikiTitle,
    displayTitle: card.wikiTitle,
    wikiTitle: card.wikiTitle,
  }),
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({
    card,
    onSelect,
    action,
  }: {
    card: { displayTitle: string };
    onSelect: () => void;
    action?: ReactNode;
  }) => (
    <div>
      <button onClick={onSelect}>{card.displayTitle}</button>
      {action}
    </div>
  ),
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ isPro: false }) }));
vi.mock('./cards/card-details-modal', () => ({ CardDetailsModal: () => null }));

import { getCatalogue, listWishlist, unwantWishlistBulk } from '@/lib/api-client';

const card = (wikiTitle: string) => ({
  id: wikiTitle,
  wikiTitle,
  rarity: 'COMMON',
  atk: 1500,
  pageviews: 1,
});
const page = (titles: string[], totalCount = titles.length) => ({
  cards: titles.map(card),
  totalCount,
  countByRarity: { COMMON: totalCount },
});
const wishlist = { ...DEFAULT_CATALOG_STATE, wishlist: true };

beforeEach(() => {
  vi.clearAllMocks();
  auth.signedIn = true;
  vi.stubGlobal('fetch', vi.fn());
  vi.mocked(getCatalogue).mockResolvedValue(page(['Dune', 'Emma', 'Ivanhoe']) as never);
  vi.mocked(listWishlist).mockRejectedValue(new Error('offline'));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Wishlist bulk remove in the catalog', () => {
  it('removes the selected cards after a confirmation', async () => {
    vi.mocked(unwantWishlistBulk).mockResolvedValue({ removed: 2 });
    render(<IndexedCatalogView initialState={wishlist} />);
    await screen.findByText('Dune');

    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Dune' }));
    // Clicking the card itself also toggles it while selecting.
    fireEvent.click(screen.getByText('Emma'));
    const bar = screen.getByRole('toolbar', { name: 'Wishlist selection' });
    expect(within(bar).getByText('2')).toBeTruthy();

    fireEvent.click(within(bar).getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Remove 2 cards from your wishlist?',
    });
    expect(unwantWishlistBulk).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(unwantWishlistBulk).toHaveBeenCalledWith({ wikiTitles: ['Dune', 'Emma'] }),
    );
    expect(await screen.findByText('Removed 2 cards from your wishlist.')).toBeTruthy();
    expect(screen.queryByRole('toolbar', { name: 'Wishlist selection' })).toBeNull();
    // The grid reloads so the removed cards disappear.
    await waitFor(() => expect(getCatalogue).toHaveBeenCalledTimes(2));
  });

  it('selects every match, loading the pages not on screen yet', async () => {
    vi.mocked(getCatalogue)
      .mockResolvedValueOnce(page(['Dune', 'Emma'], 3) as never)
      .mockResolvedValueOnce(page(['Dune', 'Emma', 'Ivanhoe'], 3) as never);
    render(<IndexedCatalogView initialState={wishlist} />);
    await screen.findByText('Dune');

    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    const bar = screen.getByRole('toolbar', { name: 'Wishlist selection' });
    fireEvent.click(within(bar).getByRole('button', { name: 'Select all' }));

    expect(await within(bar).findByText('3')).toBeTruthy();
    expect(getCatalogue).toHaveBeenLastCalledWith(
      expect.objectContaining({ wishlistOnly: true, offset: 0, limit: 100 }),
    );
    expect(within(bar).getByRole('button', { name: 'Deselect all' })).toBeTruthy();
  });

  it('clears the whole wishlist after a confirmation', async () => {
    vi.mocked(unwantWishlistBulk).mockResolvedValue({ removed: 3 });
    render(<IndexedCatalogView initialState={wishlist} />);
    await screen.findByText('Dune');

    fireEvent.click(screen.getByRole('button', { name: 'Clear wishlist…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear your wishlist?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear wishlist' }));

    await waitFor(() => expect(unwantWishlistBulk).toHaveBeenCalledWith({ all: true }));
    expect(await screen.findByText('Your wishlist is empty. 3 cards removed.')).toBeTruthy();
  });

  it('says how many cards a full clear removes, filters or not', async () => {
    vi.mocked(listWishlist).mockResolvedValue({ total: 1240 } as never);
    vi.mocked(unwantWishlistBulk).mockResolvedValue({ removed: 1240 });
    render(<IndexedCatalogView initialState={wishlist} />);
    await screen.findByText('Dune');

    fireEvent.click(screen.getByRole('button', { name: 'Clear wishlist…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear your wishlist?' });
    const confirm = await within(dialog).findByRole('button', { name: 'Remove all 1,240 cards' });
    expect(within(dialog).getByText(/This takes all 1,240 cards off your wishlist/)).toBeTruthy();
    expect(listWishlist).toHaveBeenCalledWith('viewer', { limit: 1 });

    fireEvent.click(confirm);
    await waitFor(() => expect(unwantWishlistBulk).toHaveBeenCalledWith({ all: true }));
  });

  it('keeps the selection when the removal fails and says why', async () => {
    vi.mocked(unwantWishlistBulk).mockRejectedValue(new Error('Could not update your wishlist.'));
    render(<IndexedCatalogView initialState={wishlist} />);
    await screen.findByText('Dune');

    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Dune' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove 1 card from your wishlist?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not update your wishlist.',
    );
    expect(screen.getByRole('button', { name: 'Deselect Dune' })).toBeTruthy();
  });

  it('shows no bulk tools outside the Wishlist filter or when signed out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          articles: [],
          totalCount: 0,
          countByRarity: {},
          snapshotId: 'a'.repeat(32),
          nextCursor: null,
        }),
      ),
    );
    render(<IndexedCatalogView />);
    await screen.findByText(/No matching articles/);
    expect(screen.queryByRole('button', { name: 'Select multiple' })).toBeNull();
    cleanup();

    auth.signedIn = false;
    window.history.pushState(null, '', '/catalog');
    render(<IndexedCatalogView initialState={wishlist} />);
    await waitFor(() => expect(getCatalogue).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Clear wishlist…' })).toBeNull();
  });
});
