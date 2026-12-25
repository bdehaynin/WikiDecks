// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getPublicInventory } from '@/lib/api-client';
import { ProfileTopCards } from './profile-top-cards';

vi.mock('@/lib/api-client', () => ({
  getPublicInventory: vi.fn(),
  toDisplayCardFromInventory: (row: { card: unknown }) => row.card,
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ card }: { card: { displayTitle: string } }) => <p>{card.displayTitle}</p>,
}));
vi.mock('./cards/card-details-modal', () => ({ CardDetailsModal: () => null }));

const copy = (id: string, title: string) => ({
  userCardId: id,
  card: { id: title, displayTitle: title },
});

afterEach(cleanup);

describe('ProfileTopCards', () => {
  it('shows four different cards, one copy each, and leads to the collection', async () => {
    vi.mocked(getPublicInventory).mockResolvedValue({
      cards: [
        copy('1', 'Moon'),
        copy('2', 'Moon'),
        copy('3', 'Mars'),
        copy('4', 'Venus'),
        copy('5', 'Pluto'),
        copy('6', 'Saturn'),
      ],
    } as never);
    const onSeeAll = vi.fn();
    render(<ProfileTopCards userId="u" onSeeAll={onSeeAll} />);
    await screen.findByText('Moon');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Moon',
      'Mars',
      'Venus',
      'Pluto',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));
    expect(onSeeAll).toHaveBeenCalled();
  });

  it('shows nothing for an empty collection', async () => {
    vi.mocked(getPublicInventory).mockResolvedValue({ cards: [] } as never);
    const { container } = render(<ProfileTopCards userId="u" onSeeAll={vi.fn()} />);
    await Promise.resolve();
    expect(container.textContent).toBe('');
  });
});
