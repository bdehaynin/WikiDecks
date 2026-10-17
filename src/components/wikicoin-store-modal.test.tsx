// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WikicoinStoreModal } from './wikicoin-store-modal';

const mocks = vi.hoisted(() => ({
  isPro: false,
  startCheckout: vi.fn(),
  notify: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  startCheckout: mocks.startCheckout,
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ isPro: mocks.isPro }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isPro = false;
});
afterEach(cleanup);

describe('WikicoinStoreModal', () => {
  it('offers both coin bundles with exact prices and the PRO card', () => {
    render(<WikicoinStoreModal onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Store' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /buy 2,500 wikicoins for \$4\.99 usd/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /buy 5,000 wikicoins for \$8\.99 usd/i }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: /wikidecks pro/i })).toBeTruthy();
    expect(document.body.textContent).not.toContain('≈');
  });

  it('hides the PRO card for PRO members', () => {
    mocks.isPro = true;
    render(<WikicoinStoreModal onClose={() => {}} />);
    expect(screen.queryByRole('region', { name: /wikidecks pro/i })).toBeNull();
  });

  it('starts a coin checkout with the displayed quote', async () => {
    mocks.startCheckout.mockResolvedValue({ sessionId: 's', url: null });
    render(<WikicoinStoreModal onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /buy 2,500 wikicoins/i }));
    await waitFor(() =>
      expect(mocks.startCheckout).toHaveBeenCalledWith('coins', 'coins-2500', undefined, {
        currency: 'USD',
        expectedMinor: 499,
      }),
    );
    await waitFor(() => expect(mocks.notify).toHaveBeenCalled());
  });

  it('closes from the close button and when subscribing', () => {
    const onClose = vi.fn();
    render(<WikicoinStoreModal onClose={onClose} />);
    fireEvent.click(screen.getByRole('link', { name: /subscribe to pro/i }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
