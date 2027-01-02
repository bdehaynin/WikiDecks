// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCatalogue: vi.fn(),
  listWishlist: vi.fn(),
  wantWishlistCard: vi.fn(),
  unwantWishlistCard: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('@/lib/api-client', () => ({
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getCatalogue: mocks.getCatalogue,
  listWishlist: mocks.listWishlist,
  wantWishlistCard: mocks.wantWishlistCard,
  unwantWishlistCard: mocks.unwantWishlistCard,
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

import { WishFromSearch } from './wish-from-search';

const card = (id: string, displayTitle: string) => ({
  id,
  displayTitle,
  rarity: 'RARE',
  imageUrl: null,
  isSensitive: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCatalogue.mockResolvedValue({ cards: [card('c1', 'Mount Fuji'), card('c2', 'Fuji')] });
  mocks.listWishlist.mockResolvedValue({ cards: [{ cardId: 'c2' }] });
  mocks.wantWishlistCard.mockResolvedValue({});
  mocks.unwantWishlistCard.mockResolvedValue({});
});
afterEach(cleanup);

const show = () => render(<WishFromSearch query="fuji" rarity={null} playerId="me" />);

it('offers the cards of that name, knowing which are already wished for', async () => {
  show();
  const fuji = await screen.findByRole('button', { name: 'Remove Fuji from your wishlist' });
  expect(fuji.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Add Mount Fuji to your wishlist' }));
  await screen.findByRole('button', { name: 'Remove Mount Fuji from your wishlist' });
  expect(mocks.wantWishlistCard).toHaveBeenCalledWith('c1');
  fireEvent.click(fuji);
  await screen.findByRole('button', { name: 'Add Fuji to your wishlist' });
  expect(mocks.unwantWishlistCard).toHaveBeenCalledWith('c2');
});

it('says so when a wish could not be saved, and leaves the button as it was', async () => {
  mocks.wantWishlistCard.mockRejectedValue(new Error('offline'));
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Add Mount Fuji to your wishlist' }));
  await vi.waitFor(() =>
    expect(mocks.notify).toHaveBeenCalledWith('Could not save your wishlist.', 'error'),
  );
  expect(screen.getByRole('button', { name: 'Add Mount Fuji to your wishlist' })).toBeTruthy();
});

it('shows nothing when no card has that name or the search fails', async () => {
  mocks.getCatalogue.mockResolvedValueOnce({ cards: [] });
  const { container, rerender } = show();
  await vi.waitFor(() => expect(mocks.getCatalogue).toHaveBeenCalledTimes(1));
  mocks.getCatalogue.mockRejectedValueOnce(new Error('offline'));
  rerender(<WishFromSearch query="other" rarity={null} playerId="me" />);
  await vi.waitFor(() => expect(mocks.getCatalogue).toHaveBeenCalledTimes(2));
  expect(container.innerHTML).toBe('');
});
