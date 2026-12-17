// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuction, getAverageSalePrice } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { AuctionListingModal } from './auction-listing-modal';

vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {},
  createAuction: vi.fn(),
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getAverageSalePrice: vi.fn(),
  getCollection: vi.fn(),
  listAuctions: vi.fn(async () => ({ auctions: [] })),
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ card }: { card: DisplayCard }) => <article>{card.displayTitle}</article>,
}));

const card = {
  id: 'card-1',
  wikiTitle: 'Example_article',
  displayTitle: 'Example article',
  userCardId: 'copy-1',
  isFavorite: false,
} as DisplayCard;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAverageSalePrice).mockResolvedValue({ cardId: card.id, count: 0, average: 0 });
  vi.mocked(createAuction).mockResolvedValue({} as never);
});
afterEach(cleanup);

function open() {
  render(<AuctionListingModal initialCard={card} onClose={() => {}} onCreated={() => {}} />);
}

describe('AuctionListingModal Buy now price', () => {
  it('stays an auction only when the Buy now price is left empty', async () => {
    open();
    await screen.findByText(/Leave empty for an auction only/);
    fireEvent.click(await screen.findByRole('button', { name: 'Start auction' }));
    await waitFor(() =>
      expect(createAuction).toHaveBeenCalledWith(
        expect.objectContaining({ startingBid: 10, buyoutPrice: null }),
      ),
    );
  });

  it('refuses a Buy now price under 20% above the starting price', async () => {
    open();
    fireEvent.change(await screen.findByLabelText('Starting price'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Buy now price (optional)'), {
      target: { value: '119' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start auction' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/at least 120 WikiCoins/);
    expect(createAuction).not.toHaveBeenCalled();
  });

  it('shows what the seller receives after the fee and sends the Buy now price', async () => {
    open();
    fireEvent.change(await screen.findByLabelText('Starting price'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Buy now price (optional)'), {
      target: { value: '200' },
    });
    expect(
      screen.getByText(/You would receive 190 WikiCoins after the 5% Buy now fee/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start auction' }));
    await waitFor(() =>
      expect(createAuction).toHaveBeenCalledWith(
        expect.objectContaining({ startingBid: 100, buyoutPrice: 200 }),
      ),
    );
  });
});
