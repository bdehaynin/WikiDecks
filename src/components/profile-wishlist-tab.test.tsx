// @vitest-environment jsdom
/**
 * components/profile-wishlist-tab.test.tsx
 * ---------------------------------------------------------------------------
 * Profile wishlist tab: visitors see the wanted articles, the owner can
 * remove entries in place, and the empty state speaks to each audience.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProfileWishlistTab } from './profile-wishlist-tab';

vi.mock('./player-provider', () => ({ usePlayer: () => ({ refresh: vi.fn() }) }));
vi.mock('./trade-proposal-modal', () => ({
  TradeProposalModal: ({ fromWishlist }: { fromWishlist?: boolean }) => (
    <p>{fromWishlist ? 'Trade from the wishlist' : 'Trade'}</p>
  ),
}));
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({
    card,
    neighbours,
  }: {
    card: { displayTitle: string };
    neighbours?: { next?: () => void };
  }) => (
    <div role="dialog" aria-label={card.displayTitle}>
      <button onClick={neighbours?.next}>Next card</button>
    </div>
  ),
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', () => ({
  listWishlist: vi.fn(),
  unwantWishlistCard: vi.fn(),
  toDisplayCardFromWishlist: (row: Record<string, unknown>) => ({
    ...row,
    id: row.cardId,
    categories: [],
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  }),
}));

import { listWishlist, unwantWishlistCard } from '@/lib/api-client';
import type { WishlistCardView } from '@/lib/api-client';

const mockedList = vi.mocked(listWishlist);
const mockedUnwant = vi.mocked(unwantWishlistCard);

function wantedCard(cardId: string, displayTitle: string): WishlistCardView {
  return {
    cardId,
    wikiTitle: displayTitle,
    displayTitle,
    snippet: 'A real Wikipedia article.',
    imageUrl: null,
    pageUrl: `https://en.wikipedia.org/wiki/${displayTitle.replace(/ /g, '_')}`,
    rarity: 'RARE' as const,
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 900,
    isSensitive: false,
    wantedAt: new Date().toISOString(),
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ProfileWishlistTab', () => {
  it('keeps the current player’s wishlist when a previous profile responds late', async () => {
    let finishPrevious!: (value: Awaited<ReturnType<typeof listWishlist>>) => void;
    mockedList.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPrevious = resolve;
        }),
    );
    mockedList.mockResolvedValueOnce({
      user: { id: 'u-current', username: 'Current' },
      cards: [wantedCard('current', 'Grace Hopper')],
      total: 1,
    });
    const { rerender } = render(<ProfileWishlistTab userId="u-previous" isSelf={false} />);
    rerender(<ProfileWishlistTab userId="u-current" isSelf={false} />);
    await screen.findByText('Grace Hopper');
    await act(async () => {
      finishPrevious({
        user: { id: 'u-previous', username: 'Previous' },
        cards: [wantedCard('previous', 'Ada Lovelace')],
        total: 1,
      });
    });
    expect(screen.getByText('Grace Hopper')).toBeTruthy();
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
  });

  it('shows visitors the wanted articles without remove actions', async () => {
    mockedList.mockResolvedValue({
      user: { id: 'u-pal', username: 'Pal' },
      cards: [wantedCard('c-1', 'Ada Lovelace')],
      total: 1,
    });
    const { container } = render(<ProfileWishlistTab userId="u-pal" isSelf={false} />);
    await act(async () => {});
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
    expect(container.querySelector('ul')?.className).toContain('grid-cols-3');
    expect(container.querySelector('ul')?.className).toContain('sm:grid-cols-4');
    expect(screen.queryByRole('button', { name: /remove .* from your wishlist/i })).toBeNull();
  });

  it('lets the owner remove entries in place', async () => {
    mockedList.mockResolvedValue({
      user: { id: 'u-me', username: 'Me' },
      cards: [wantedCard('c-1', 'Ada Lovelace')],
      total: 1,
    });
    mockedUnwant.mockResolvedValue({ cardId: 'c-1', removed: true });
    render(<ProfileWishlistTab userId="u-me" isSelf />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /remove ada lovelace/i }));
    await act(async () => {});
    expect(mockedUnwant).toHaveBeenCalledWith(null, 'Ada Lovelace');
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
  });

  it('loads the next page on demand', async () => {
    mockedList
      .mockResolvedValueOnce({
        user: { id: 'u-pal', username: 'Pal' },
        cards: [wantedCard('c-1', 'Ada Lovelace')],
        total: 2,
      })
      .mockResolvedValueOnce({
        user: { id: 'u-pal', username: 'Pal' },
        cards: [wantedCard('c-2', 'Grace Hopper')],
        total: 2,
      });
    render(<ProfileWishlistTab userId="u-pal" isSelf={false} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /show more \(1 left\)/i }));
    await act(async () => {});
    expect(mockedList).toHaveBeenLastCalledWith('u-pal', {
      limit: 60,
      offset: 1,
      ownedOnly: false,
    });
    expect(screen.getByText('Grace Hopper')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });

  it('explains the empty shelf to each audience', async () => {
    mockedList.mockResolvedValue({ user: { id: 'u-me', username: 'Me' }, cards: [], total: 0 });
    render(<ProfileWishlistTab userId="u-me" isSelf />);
    await act(async () => {});
    expect(screen.getByText(/use the heart on an unowned card/i)).toBeTruthy();
    cleanup();
    mockedList.mockResolvedValue({ user: { id: 'u-pal', username: 'Pal' }, cards: [], total: 0 });
    render(<ProfileWishlistTab userId="u-pal" isSelf={false} />);
    await act(async () => {});
    expect(screen.getByText(/has not added any cards to their wishlist/i)).toBeTruthy();
  });

  it("shows a visitor which of a friend's wishes they have", async () => {
    const user = { id: 'u-pal', username: 'Pal' };
    mockedList.mockResolvedValueOnce({
      user,
      cards: [wantedCard('a', 'Ada Lovelace'), wantedCard('b', 'Alan Turing')],
      total: 2,
      ownedTotal: 1,
    });
    render(<ProfileWishlistTab userId="u-pal" isSelf={false} />);
    await act(async () => {});
    mockedList.mockResolvedValueOnce({
      user,
      cards: [wantedCard('b', 'Alan Turing')],
      total: 1,
      ownedTotal: 1,
    });
    fireEvent.click(screen.getByRole('button', { name: 'You have 1' }));
    await act(async () => {});
    expect(mockedList).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ ownedOnly: true }),
    );
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
    expect(screen.getByText('Alan Turing')).toBeTruthy();
  });

  it('offers a friend the cards they wish for, and nothing to someone who is no friend', async () => {
    mockedList.mockResolvedValue({
      user: { id: 'u-pal', username: 'Pal' },
      cards: [wantedCard('b', 'Alan Turing')],
      total: 1,
      ownedTotal: 1,
    });
    const { rerender } = render(<ProfileWishlistTab userId="u-pal" isSelf={false} />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Offer a card' })).toBeNull();
    rerender(<ProfileWishlistTab userId="u-pal" isSelf={false} tradeWith="Pal" />);
    fireEvent.click(screen.getByRole('button', { name: 'Offer a card' }));
    expect(screen.getByText('Trade from the wishlist')).toBeTruthy();
  });

  it('opens a wished card, and the next one from its window', async () => {
    mockedList.mockResolvedValue({
      user: { id: 'u-pal', username: 'Pal' },
      cards: [wantedCard('a', 'Ada Lovelace'), wantedCard('b', 'Alan Turing')],
      total: 2,
    });
    render(<ProfileWishlistTab userId="u-pal" isSelf={false} />);
    fireEvent.click(await screen.findByText('Ada Lovelace'));
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
    expect(screen.getByRole('dialog', { name: 'Alan Turing' })).toBeTruthy();
  });
});
