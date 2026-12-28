'use client';

import {
  createContext,
  startTransition,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import { chargeAmount, isChargeableCurrency, localPrice, localeCurrency } from '@/lib/local-prices';
import { purchaseLock, type PurchaseLock } from '@/lib/purchases';
import { SelectMenu } from './select-menu';

const STORAGE_KEY = 'wikidecks.currency.v1';
const DEFAULT_RATES = { USD: 1 };
const PriceContext = createContext({
  formatPrice: (cents: number) => localPrice(cents),
  chargeFor: (cents: number): { currency: string; expectedMinor: number } => ({
    currency: 'USD',
    expectedMinor: cents,
  }),
  currency: 'USD',
  currencies: ['USD'],
  setCurrency: (_currency: string) => {},
  /** True when the server says the visitor's country cannot buy. */
  purchasesBlocked: false,
});

export function PriceProvider({ children }: { children: React.ReactNode }) {
  const [rates, setRates] = useState<Record<string, number>>(DEFAULT_RATES);
  const [preferred, setPreferred] = useState('');
  const [detected, setDetected] = useState('USD');
  const [purchasesBlocked, setPurchasesBlocked] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    // Transitions: see `auth-provider.tsx`.
    startTransition(() => {
      setDetected(localeCurrency(navigator.language));
      try {
        setPreferred(localStorage.getItem(STORAGE_KEY) ?? '');
      } catch {
        /* Storage may be disabled. */
      }
    });
    void fetch('/api/prices', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (data.rates && typeof data.rates === 'object') {
          const valid: Record<string, number> = { USD: 1 };
          for (const [code, rate] of Object.entries(data.rates)) {
            if (
              /^[A-Z]{3}$/.test(code) &&
              typeof rate === 'number' &&
              Number.isFinite(rate) &&
              rate > 0
            )
              valid[code] = rate;
          }
          for (const code of Object.keys(valid)) {
            if (!isChargeableCurrency(code, valid)) delete valid[code];
          }
          startTransition(() => setRates(valid));
        }
        startTransition(() => {
          if (typeof data.currency === 'string') setDetected(data.currency);
          if (data.purchasesBlocked === true) setPurchasesBlocked(true);
        });
      })
      .catch(() => {
        /* USD remains available offline. */
      });
    return () => controller.abort();
  }, []);
  const currency = rates[preferred || detected] ? preferred || detected : 'USD';
  const value = useMemo(
    () => ({
      currency,
      purchasesBlocked,
      currencies: Object.keys(rates).sort(),
      formatPrice: (cents: number) => localPrice(cents, currency, rates),
      chargeFor: (cents: number) => {
        const charge = chargeAmount(cents, currency, rates);
        return { currency: charge.currency, expectedMinor: charge.minor };
      },
      setCurrency: (next: string) => {
        if (!rates[next]) return;
        setPreferred(next);
        try {
          localStorage.setItem(STORAGE_KEY, next);
        } catch {
          /* Still usable for this visit. */
        }
      },
    }),
    [currency, rates, purchasesBlocked],
  );
  return <PriceContext.Provider value={value}>{children}</PriceContext.Provider>;
}

export function usePrices() {
  return useContext(PriceContext);
}

/**
 * Why real-money buy buttons are disabled for this visitor ("Coming soon"
 * while sales are paused, "Purchases are not available in your country" in a
 * blocked country), or null when they are live. Coin purchases ignore it.
 */
export function usePurchaseLock(): PurchaseLock | null {
  return purchaseLock(usePrices().purchasesBlocked);
}

export function LocalPrice({ cents }: { cents: number }) {
  return <>{usePrices().formatPrice(cents)}</>;
}

export function CurrencySelector() {
  const { currency, currencies, setCurrency } = usePrices();
  const id = useId();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-ink-muted">
      <div className="inline-flex items-center gap-2">
        <label htmlFor={id}>Display currency</label>
        <SelectMenu
          id={id}
          label="Display currency"
          size="sm"
          value={currency}
          onChange={setCurrency}
          className="min-w-[5.5rem]"
          options={currencies.map((code) => ({ value: code, label: code }))}
        />
      </div>
      <p>Everything, PRO included, is charged in {currency} at exactly the price shown.</p>
    </div>
  );
}
