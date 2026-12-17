// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LinkedCardsSection } from './linked-cards';
import { getLinkedCards } from '@/lib/api-client';

vi.mock('@/lib/api-client', () => ({ getLinkedCards: vi.fn() }));

afterEach(cleanup);

describe('LinkedCardsSection', () => {
  it('lists linked cards and how many the player owns', async () => {
    vi.mocked(getLinkedCards).mockResolvedValue({
      total: 14,
      owned: 1,
      cards: [
        { id: 'n', displayTitle: 'Nepal', rarity: 'RARE', direction: 'both', owned: true },
        { id: 'k', displayTitle: 'K2', rarity: 'COMMON', direction: 'out', owned: false },
      ],
    });
    render(<LinkedCardsSection cardId="everest" />);
    expect(await screen.findByText('Nepal')).toBeTruthy();
    expect(screen.getByText(/you own 1 of 14/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Nepal/ }).getAttribute('href')).toBe('/card/n');
    expect(screen.getByText(/12 more linked cards/)).toBeTruthy();
  });

  it('stays out of the way when nothing links or the lookup fails', async () => {
    vi.mocked(getLinkedCards).mockRejectedValue(new Error('down'));
    const { container } = render(<LinkedCardsSection cardId="x" />);
    await vi.waitFor(() => expect(container.textContent).toBe(''));
  });
});
