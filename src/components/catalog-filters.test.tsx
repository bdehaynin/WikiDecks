// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { CatalogFilterBar } from './catalog-filters';

afterEach(cleanup);

const base = {
  wishlistOnly: false,
  canWishlist: true,
  onWishlist: () => {},
  selected: new Set<never>(),
  onToggle: () => {},
  onClear: () => {},
};

it('offers Hide owned only when the page passes a handler', () => {
  render(<CatalogFilterBar {...base} />);
  expect(screen.queryByRole('button', { name: 'Hide owned' })).toBeNull();
});

it('toggles Hide owned and reflects its pressed state', () => {
  const onHideOwned = vi.fn();
  const { rerender } = render(
    <CatalogFilterBar {...base} hideOwned={false} onHideOwned={onHideOwned} />,
  );
  const button = screen.getByRole('button', { name: 'Hide owned' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button);
  expect(onHideOwned).toHaveBeenCalledOnce();
  rerender(<CatalogFilterBar {...base} hideOwned onHideOwned={onHideOwned} />);
  expect(screen.getByRole('button', { name: 'Hide owned' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
});

it('shows visitors a visible sign-in link instead of a greyed-out Wishlist filter', () => {
  render(<CatalogFilterBar {...base} canWishlist={false} />);
  expect(screen.queryByRole('button', { name: 'Wishlist' })).toBeNull();
  const link = screen.getByRole('link', { name: 'Sign in for your wishlist' });
  expect(link.getAttribute('href')).toBe('/login?callbackUrl=%2Fcatalog');
});
