// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WikicoinStoreModal } from './wikicoin-store-modal';

const mocks = vi.hoisted(() => ({
  isPro: false,
  startCheckout: vi.fn(),
  notify: vi.fn(),
  getAccount: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  startCheckout: mocks.startCheckout,
  getAccount: mocks.getAccount,
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'authenticated' }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ isPro: mocks.isPro }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isPro = false;
  mocks.getAccount.mockResolvedValue({ firstPurchase: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('WikicoinStoreModal', () => {
  it('offers both coin bundles with exact prices and the PRO card', () => {
    render(<WikicoinStoreModal onClose={() => {}} />);
    expect(screen.getByRole('dialog', { name: 'Store' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /buy 2,500 wikicoins for \$3\.49 usd/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /buy 6,000 wikicoins for \$6\.49 usd/i }),
    ).toBeTruthy();
    expect(screen.getByRole('region', { name: /wikidecks pro/i })).toBeTruthy();
    expect(document.body.textContent).not.toContain('≈');
  });

  it('tells a player who never bought coins that the small bundle is doubled once', async () => {
    mocks.getAccount.mockResolvedValue({ firstPurchase: true });
    render(<WikicoinStoreModal onClose={() => {}} />);
    expect(await screen.findAllByText('First purchase: 5,000 instead of 2,500')).toHaveLength(1);
  });

  it('says nothing of it to a player who already bought coins', async () => {
    render(<WikicoinStoreModal onClose={() => {}} />);
    await waitFor(() => expect(mocks.getAccount).toHaveBeenCalled());
    expect(screen.queryByText(/first purchase/i)).toBeNull();
  });

  it('leads to the rewards while nothing can be bought', () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'true');
    const close = vi.fn();
    render(<WikicoinStoreModal onClose={close} />);
    const link = screen.getByRole('link', { name: 'Earn WikiCoins' });
    expect(link.getAttribute('href')).toBe('/rewards');
    fireEvent.click(link);
    expect(close).toHaveBeenCalled();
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
        expectedMinor: 349,
      }),
    );
    await waitFor(() => expect(mocks.notify).toHaveBeenCalled());
  });

  it('subscribes to PRO through Stripe checkout instead of the /pro page', async () => {
    mocks.startCheckout.mockResolvedValue({ sessionId: 's', url: null });
    render(<WikicoinStoreModal onClose={() => {}} />);
    expect(screen.queryByRole('link', { name: /subscribe to pro/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /subscribe to pro/i }));
    await waitFor(() =>
      expect(mocks.startCheckout).toHaveBeenCalledWith('pro', undefined, undefined, {
        currency: 'USD',
        expectedMinor: 799,
      }),
    );
  });
});
