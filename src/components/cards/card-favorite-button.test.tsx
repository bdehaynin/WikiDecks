// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setFavorite } from '@/lib/api-client';
import { CardFavoriteButton } from './card-favorite-button';

vi.mock('@/lib/api-client', () => ({
  setFavorite: vi.fn(),
  errorMessage: (_cause: unknown, fallback: string) => fallback,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CardFavoriteButton', () => {
  it('persists the exact owned copy and reports the saved state', async () => {
    vi.mocked(setFavorite).mockResolvedValue({ userCardId: 'new-copy', isFavorite: true });
    const changed = vi.fn();
    render(
      <CardFavoriteButton
        userCardId="new-copy"
        title="Ada"
        isFavorite={false}
        onChanged={changed}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Favorite Ada' }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith(true));
    expect(setFavorite).toHaveBeenCalledWith('new-copy', true);
    expect(
      screen.getByRole('button', { name: 'Unfavorite Ada' }).getAttribute('aria-pressed'),
    ).toBe('true');
  });
  it('restores the previous star and reports a rejected update', async () => {
    vi.mocked(setFavorite).mockRejectedValue(new Error('offline'));
    render(<CardFavoriteButton userCardId="copy" title="Ada" isFavorite={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Favorite Ada' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Favorite Ada' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });
  it('draws a bare outline star that fills with gold once favorited', async () => {
    vi.mocked(setFavorite).mockResolvedValue({ userCardId: 'copy', isFavorite: true });
    render(<CardFavoriteButton userCardId="copy" title="Ada" isFavorite={false} />);
    const button = screen.getByRole('button', { name: 'Favorite Ada' });
    // No bubble behind the star, and no spinner swapped in while it saves.
    expect(button.className).not.toMatch(/bg-slate/);
    expect(button.querySelector('svg')?.getAttribute('data-filled')).toBe('false');
    fireEvent.click(button);
    expect(button.querySelector('svg')?.getAttribute('data-filled')).toBe('true');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Unfavorite Ada' })).toBeTruthy(),
    );
    expect(button.querySelector('.motion-safe\\:animate-favorite-pop')).toBeTruthy();
  });
  it('does not animate a star that was already a favorite', () => {
    render(<CardFavoriteButton userCardId="copy" title="Ada" isFavorite />);
    const button = screen.getByRole('button', { name: 'Unfavorite Ada' });
    expect(button.querySelector('svg')?.getAttribute('data-filled')).toBe('true');
    expect(button.querySelector('.motion-safe\\:animate-favorite-pop')).toBeNull();
  });
});
