// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuction, getAverageSalePrice, getCollection } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { PackQuickListModal } from './pack-quick-list-modal';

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
  userCardId: 'exact-pull',
  isFavorite: false,
} as DisplayCard;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAverageSalePrice).mockResolvedValue({ cardId: card.id, count: 3, average: 120 });
  vi.mocked(createAuction).mockResolvedValue({} as never);
});
afterEach(cleanup);

describe('PackQuickListModal', () => {
  it('shows realised average and lists the exact fresh pull without searching for another copy', async () => {
    const listed = vi.fn();
    render(<PackQuickListModal card={card} onClose={() => {}} onListed={listed} />);
    // The coin beside it is a picture, so the average is a bare number.
    expect(await screen.findByText('120')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Starting price'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start auction' }));
    await waitFor(() =>
      expect(createAuction).toHaveBeenCalledWith({
        userCardId: 'exact-pull',
        startingBid: 120,
        durationHours: 24,
      }),
    );
    expect(getCollection).not.toHaveBeenCalled();
    expect(listed).toHaveBeenCalledTimes(1);
  });

  it('never substitutes another copy for a favorite-locked pull', async () => {
    render(
      <PackQuickListModal
        card={{ ...card, isFavorite: true }}
        onClose={() => {}}
        onListed={() => {}}
      />,
    );
    await screen.findByText('Nothing available to list.');
    expect(screen.queryByRole('button', { name: 'Start auction' })).toBeNull();
    expect(getCollection).not.toHaveBeenCalled();
    expect(createAuction).not.toHaveBeenCalled();
  });

  it('distinguishes unavailable average data from a card with no completed sales', async () => {
    vi.mocked(getAverageSalePrice).mockRejectedValueOnce(new Error('Offline'));
    render(<PackQuickListModal card={card} onClose={() => {}} onListed={() => {}} />);
    await screen.findByText('Unavailable');
    expect(screen.queryByText('No sales yet')).toBeNull();
  });
});
