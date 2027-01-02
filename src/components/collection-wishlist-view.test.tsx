// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CollectionWishlistView } from './collection-wishlist-view';

const mocks = vi.hoisted(() => ({
  listWishlist: vi.fn(),
  unwantWishlistBulk: vi.fn(),
  notify: vi.fn(),
  address: '',
}));

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mocks.address) }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me' } }, status: 'authenticated' }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('@/lib/use-debounced-value', () => ({ useDebouncedValue: (value: unknown) => value }));
vi.mock('@/lib/api-client', () => ({
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  listWishlist: mocks.listWishlist,
  unwantWishlistBulk: mocks.unwantWishlistBulk,
  toDisplayCardFromWishlist: (row: { displayTitle: string }) => row,
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./wiki-card', () => ({
  ArtworkFallback: ({ label }: { label: string }) => <span>{`no picture of ${label}`}</span>,
  WikiCard: ({ card, onSelect }: { card: { displayTitle: string }; onSelect?: () => void }) => (
    <button type="button" onClick={onSelect}>
      {card.displayTitle}
    </button>
  ),
}));

function row(title: string) {
  return { cardId: title, playable: true, wikiTitle: title, displayTitle: title, pageUrl: '' };
}

beforeEach(() => {
  mocks.listWishlist.mockResolvedValue({
    user: { id: 'u-me', username: 'Me' },
    cards: [row('Ada Lovelace'), row('Grace Hopper'), row('Alan Turing')],
    total: 3,
  });
  mocks.unwantWishlistBulk.mockResolvedValue({ removed: 2 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CollectionWishlistView', () => {
  it('starts with the cards friends have when the address asks for them', async () => {
    mocks.address = 'show=friends';
    render(<CollectionWishlistView />);
    mocks.address = '';
    await screen.findByText('Ada Lovelace');
    expect(mocks.listWishlist.mock.calls[0]?.[1]).toMatchObject({ friendsHave: true });
  });

  it('leads to the lots of wished cards when some are at auction', async () => {
    const answer = { user: { id: 'u-me', username: 'Me' }, cards: [row('Ada Lovelace')], total: 1 };
    mocks.listWishlist.mockResolvedValue({ ...answer, lots: 2 });
    const { unmount } = render(<CollectionWishlistView />);
    const link = await screen.findByRole('link', { name: '2 at auction' });
    expect(link.getAttribute('href')).toBe('/auctions?show=wished');
    unmount();
    mocks.listWishlist.mockResolvedValue({ ...answer, lots: 0 });
    render(<CollectionWishlistView />);
    await screen.findByText('Ada Lovelace');
    expect(screen.queryByRole('link', { name: /at auction/ })).toBeNull();
  });

  it('keeps the cards friends have, and shows all again', async () => {
    mocks.listWishlist.mockResolvedValue({
      user: { id: 'u-me', username: 'Me' },
      cards: [row('Ada Lovelace')],
      total: 1,
      friendsHave: 1,
    });
    render(<CollectionWishlistView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Friends have 1' }));
    await waitFor(() =>
      expect(mocks.listWishlist).toHaveBeenLastCalledWith(
        'u-me',
        expect.objectContaining({ friendsHave: true }),
      ),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Friends have 1', pressed: true }));
    await waitFor(() =>
      expect(mocks.listWishlist.mock.lastCall![1]).not.toHaveProperty('friendsHave'),
    );
  });

  it('draws a wish that is not a card yet as a readable tile that opens Wikipedia', async () => {
    mocks.listWishlist.mockResolvedValue({
      user: { id: 'u-me', username: 'Me' },
      cards: [
        {
          ...row('Hedy Lamarr'),
          playable: false,
          pageUrl: 'https://en.wikipedia.org/wiki/Hedy_Lamarr',
        },
      ],
      total: 1,
    });
    render(<CollectionWishlistView />);

    const tile = await screen.findByTestId('wishlist-pending-tile');
    expect(tile.getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Hedy_Lamarr');
    expect(tile.textContent).toContain('no picture of Hedy Lamarr');
    expect(tile.textContent).toContain('Not in the game yet');
    expect(tile.textContent).toContain('Read on Wikipedia');
  });

  it('removes several selected cards in one request', async () => {
    render(<CollectionWishlistView />);
    await screen.findByText('Ada Lovelace');
    expect(mocks.listWishlist).toHaveBeenCalledWith('u-me', { limit: 60, offset: 0, q: '' });

    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Ada Lovelace' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Alan Turing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove selected' }));

    await waitFor(() =>
      expect(mocks.unwantWishlistBulk).toHaveBeenCalledWith({
        wikiTitles: ['Ada Lovelace', 'Alan Turing'],
      }),
    );
    expect(mocks.notify).toHaveBeenCalledWith('2 cards removed from your wishlist.', 'success');
    expect(mocks.listWishlist).toHaveBeenCalledTimes(2);
  });

  it('clears the whole wishlist only after confirming', async () => {
    mocks.unwantWishlistBulk.mockResolvedValue({ removed: 3 });
    render(<CollectionWishlistView />);
    await screen.findByText('Ada Lovelace');
    fireEvent.click(screen.getByRole('button', { name: 'Clear wishlist' }));
    expect(mocks.unwantWishlistBulk).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove 3 cards' }));
    await waitFor(() => expect(mocks.unwantWishlistBulk).toHaveBeenCalledWith({ all: true }));
    await act(async () => {});
    expect(mocks.notify).toHaveBeenCalledWith('Wishlist cleared: 3 cards removed.', 'success');
  });

  it('points an empty wishlist to the catalog and the sets', async () => {
    mocks.listWishlist.mockResolvedValue({ user: { id: 'u-me' }, cards: [], total: 0 });
    render(<CollectionWishlistView />);
    expect(await screen.findByText('Your wishlist is empty')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear wishlist' })).toBeNull();
  });
});
