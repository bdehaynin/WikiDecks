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
  it('renders a dense tap target in compact mode with identical behaviour', async () => {
    vi.mocked(setFavorite).mockResolvedValue({ userCardId: 'copy', isFavorite: true });
    const changed = vi.fn();
    render(
      <CardFavoriteButton
        compact
        userCardId="copy"
        title="Ada"
        isFavorite={false}
        onChanged={changed}
      />,
    );
    const button = screen.getByRole('button', { name: 'Favorite Ada' });
    expect(button.className).toMatch(/h-4 w-4/);
    fireEvent.click(button);
    await waitFor(() => expect(changed).toHaveBeenCalledWith(true));
  });
});
