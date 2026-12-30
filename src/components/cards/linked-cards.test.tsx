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
        { id: 'n', displayTitle: 'Nepal', rarity: 'RARE', owned: true },
        { id: 'k', displayTitle: 'K2', rarity: 'COMMON', owned: false },
        ...Array.from({ length: 12 }, (_, i) => ({
          id: `m${i}`,
          displayTitle: `Mountain ${i}`,
          rarity: 'COMMON' as const,
          owned: false,
        })),
      ],
    });
    render(<LinkedCardsSection cardId="everest" />);
    const toggle = await screen.findByRole('button', { name: /Linked cards/ });
    await vi.waitFor(() => expect(screen.getByText(/you own 1 of 14/)).toBeTruthy());
    // Folded by default: one line with the count, the chips after a tap.
    expect(screen.queryByText('Nepal')).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // Tall enough for a thumb: it was one thin line of text.
    expect(toggle.parentElement?.className).toContain('min-h-12');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Nepal')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Nepal/ }).getAttribute('href')).toBe(
      '/catalog?q=Nepal&card=n',
    );
    expect(screen.getAllByRole('link')).toHaveLength(12);
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(screen.getAllByRole('link')).toHaveLength(14);
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  });

  it('explains itself on hover or a tap, and a mouse click does nothing', async () => {
    vi.mocked(getLinkedCards).mockResolvedValue({
      total: 1,
      owned: 0,
      cards: [{ id: 'n', displayTitle: 'Nepal', rarity: 'RARE', owned: false }],
    });
    render(<LinkedCardsSection cardId="everest" />);
    const toggle = await screen.findByRole('button', { name: /you own 0 of 1/ });
    const help = screen.getByRole('button', { name: 'About linked cards' });
    const tile = document.getElementById(help.getAttribute('aria-describedby')!)!;
    const shown = () => !tile.className.includes('invisible');
    const press = (pointerType: string) => {
      fireEvent.pointerDown(help, { pointerType });
      fireEvent.click(help);
    };
    expect(shown()).toBe(false);
    fireEvent.pointerEnter(help, { pointerType: 'mouse' });
    expect(shown()).toBe(true);
    press('mouse');
    expect(shown()).toBe(true);
    fireEvent.pointerLeave(help, { pointerType: 'mouse' });
    expect(shown()).toBe(false);

    press('touch');
    expect(shown()).toBe(true);
    fireEvent.pointerDown(document.body, { pointerType: 'touch' });
    expect(shown()).toBe(false);
    // None of it opened the list.
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('stays out of the way when nothing links or the lookup fails', async () => {
    vi.mocked(getLinkedCards).mockRejectedValue(new Error('down'));
    const { container } = render(<LinkedCardsSection cardId="x" />);
    await vi.waitFor(() => expect(container.textContent).toBe(''));
  });
});
