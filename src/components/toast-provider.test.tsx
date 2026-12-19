// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider, useToast, type ToastLink } from './toast-provider';

vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));

function Trigger({ link }: { link?: ToastLink }) {
  const { notify } = useToast();
  return (
    <button type="button" onClick={() => notify('3 missing cards added.', 'success', link)}>
      Go
    </button>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ToastProvider', () => {
  it('shows a link after the message, and tapping it closes the toast', () => {
    render(
      <ToastProvider>
        <Trigger link={{ label: 'View wishlist', href: '/collection/wishlist' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));

    const link = screen.getByRole('link', { name: 'View wishlist' });
    expect(link.getAttribute('href')).toBe('/collection/wishlist');
    fireEvent.click(link);
    expect(screen.queryByText(/3 missing cards added/)).toBeNull();
  });

  it('keeps a toast with a link on screen longer than a plain one', () => {
    render(
      <ToastProvider>
        <Trigger link={{ label: 'View wishlist', href: '/collection/wishlist' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));

    act(() => vi.advanceTimersByTime(4000));
    expect(screen.getByText(/3 missing cards added/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.queryByText(/3 missing cards added/)).toBeNull();
  });

  it('closes a plain confirmation after a short while', () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(screen.queryByRole('link')).toBeNull();
    act(() => vi.advanceTimersByTime(3600));
    expect(screen.queryByText(/3 missing cards added/)).toBeNull();
  });
});
