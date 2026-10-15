// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CurrencySelector, LocalPrice, PriceProvider } from './price-provider';

afterEach(() => {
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

it('detects location, allows a saved override and keeps other prices consistent', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue({
        ok: true,
        json: async () => ({ currency: 'CAD', rates: { USD: 1, CAD: 1.5, GBP: 0.8 } }),
      }),
  );
  const view = render(<Prices />);
  await waitFor(() => expect(screen.getByTestId('price').textContent).toBe('≈ CA$11.99 CAD'));
  fireEvent.change(screen.getByLabelText('Display currency'), { target: { value: 'GBP' } });
  expect(screen.getByTestId('price').textContent).toBe('≈ £6.39 GBP');
  expect(localStorage.getItem('wikidecks.currency.v1')).toBe('GBP');
  view.unmount();
  render(<Prices />);
  await waitFor(() => expect(screen.getByTestId('price').textContent).toBe('≈ £6.39 GBP'));
});

it('keeps USD prices usable when the rate service fails', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  await act(async () => {
    render(<Prices />);
  });
  expect(screen.getByTestId('price').textContent).toBe('$7.99 USD');
});
