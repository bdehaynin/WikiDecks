// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createAuction, getAverageSalePrice, getCollection } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { PackQuickListModal } from './pack-quick-list-modal';

vi.mock('@/lib/api-client', () => ({
  createAuction: vi.fn(),
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  getAverageSalePrice: vi.fn(),
  getCollection: vi.fn(),
}));

const mockedCreate = vi.mocked(createAuction);
const mockedAverage = vi.mocked(getAverageSalePrice);
const mockedCollection = vi.mocked(getCollection);

const card = {
  id: 'card-1',
  wikiTitle: 'Example_article',
  displayTitle: 'Example article',
} as DisplayCard;

describe('PackQuickListModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedCollection.mockResolvedValue({
      cards: [{ id: 'card-1', userCardId: 'copy-1', isFavorite: false, inAuction: false }],
    } as never);
    mockedAverage.mockResolvedValue({ cardId: 'card-1', count: 3, average: 120 });
    mockedCreate.mockResolvedValue({} as never);
  });

  it('shows completed-sale average and lists a matching eligible owned copy in place', async () => {
    const onClose = vi.fn();
    render(<PackQuickListModal card={card} onClose={onClose} />);

    expect(await screen.findByText(/120 wikicoins/i)).toBeDefined();
    expect(screen.getByLabelText(/starting bid/i)).toHaveProperty('value', '120');
    fireEvent.click(screen.getByRole('button', { name: 'List card' }));

    await waitFor(() =>
      expect(mockedCreate).toHaveBeenCalledWith({
        userCardId: 'copy-1',
        startingBid: 120,
        durationHours: 72,
      }),
    );
    expect((await screen.findByRole('status')).textContent).toMatch(
      /continue revealing this pack/i,
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
