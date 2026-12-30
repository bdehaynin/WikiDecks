// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CurrencySelector, LocalPrice, PriceProvider, usePurchaseLock } from './price-provider';
import { pickMenuOption } from './select-menu-testing';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function Prices() {
  return (
    <PriceProvider>
      <CurrencySelector />
      <span data-testid="price">
        <LocalPrice cents={799} />
      </span>
    </PriceProvider>
  );
}

it('starts in the currency of the visitor country, and keeps the one they pick', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ currency: 'CAD', rates: { USD: 1, CAD: 1.5, GBP: 0.8 } }),
    }),
  );
  const view = render(<Prices />);
  await waitFor(() => expect(screen.getByTestId('price').textContent).toBe('CA$11.99 CAD'));
  pickMenuOption('Currency', 'GBP');
  expect(screen.getByTestId('price').textContent).toBe('£6.39');
  expect(localStorage.getItem('wikidecks.currency.v1')).toBe('GBP');
  view.unmount();
  render(<Prices />);
  await waitFor(() => expect(screen.getByTestId('price').textContent).toBe('£6.39'));
});

it('shows USD when the country has no currency here, whatever the browser language', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('fr-FR');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rates: { USD: 1, EUR: 0.9 } }) }),
  );
  await act(async () => {
    render(<Prices />);
  });
  expect(screen.getByTestId('price').textContent).toBe('$7.99 USD');
});

it('keeps USD prices usable when the rate service fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  await act(async () => {
    render(<Prices />);
  });
  expect(screen.getByTestId('price').textContent).toBe('$7.99 USD');
});

function LockLabel() {
  return <span data-testid="lock">{usePurchaseLock()?.label ?? 'Buy'}</span>;
}

it('shows "not available in your country" for visitors in Japan and never offers JPY', async () => {
  vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
  localStorage.setItem('wikidecks.currency.v1', 'JPY');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ purchasesBlocked: true, rates: { USD: 1, JPY: 150, CAD: 1.5 } }),
    }),
  );
  render(
    <PriceProvider>
      <CurrencySelector />
      <LockLabel />
      <span data-testid="price">
        <LocalPrice cents={799} />
      </span>
    </PriceProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId('lock').textContent).toBe(
      'Purchases are not available in your country',
    ),
  );
  expect(screen.getByTestId('price').textContent).toBe('$7.99 USD');
  fireEvent.click(screen.getByRole('combobox', { name: 'Currency' }));
  const options = screen.getAllByRole('option').map((option) => option.textContent);
  expect(options).not.toContain('JPY');
  expect(options.length).toBeGreaterThan(0);
});

it('keeps "Coming soon" while sales are paused, wherever the visitor is', async () => {
  vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'true');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ purchasesBlocked: true }) }),
  );
  await act(async () => {
    render(
      <PriceProvider>
        <LockLabel />
      </PriceProvider>,
    );
  });
  expect(screen.getByTestId('lock').textContent).toBe('Coming soon');
});
