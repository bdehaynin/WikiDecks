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

describe('AuctionListingModal', () => {
  it('lists an auction with no Buy now price', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Start auction' }));
    await waitFor(() =>
      expect(createAuction).toHaveBeenCalledWith(expect.objectContaining({ startingBid: 10 })),
    );
    expect(vi.mocked(createAuction).mock.calls[0]![0]).not.toHaveProperty('buyoutPrice');
    expect(screen.queryByLabelText(/Buy now/)).toBeNull();
  });
});
