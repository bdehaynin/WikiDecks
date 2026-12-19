// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
    const toggle = await screen.findByRole('button', { name: /Linked cards/ });
    await vi.waitFor(() => expect(screen.getByText(/you own 1 of 14/)).toBeTruthy());
    // Folded by default: one line with the count, the chips after a tap.
    expect(screen.queryByText('Nepal')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Nepal')).toBeTruthy();
    expect(screen.getByText(/\+10% attack/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Nepal/ }).getAttribute('href')).toBe('/card/n');
    expect(screen.getByText(/12 more linked cards/)).toBeTruthy();
  });

  it('stays out of the way when nothing links or the lookup fails', async () => {
    vi.mocked(getLinkedCards).mockRejectedValue(new Error('down'));
    const { container } = render(<LinkedCardsSection cardId="x" />);
    await vi.waitFor(() => expect(container.textContent).toBe(''));
  });
});
