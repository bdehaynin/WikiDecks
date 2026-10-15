'use client';

import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { localPrice, localeCurrency } from '@/lib/local-prices';

const STORAGE_KEY = 'wikidecks.currency.v1';
const DEFAULT_RATES = { USD: 1 };
const PriceContext = createContext({
  formatPrice: (cents: number) => localPrice(cents),
  currency: 'USD',
  currencies: ['USD'],
  setCurrency: (_currency: string) => {},
});

export function PriceProvider({ children }: { children: React.ReactNode }) {
  const [rates, setRates] = useState<Record<string, number>>(DEFAULT_RATES);
  const [preferred, setPreferred] = useState('');
  const [detected, setDetected] = useState('USD');
  const [locale, setLocale] = useState('en-US');
  useEffect(() => {
    const controller = new AbortController();
    setLocale(navigator.language);
    setDetected(localeCurrency(navigator.language));
    try {
      setPreferred(localStorage.getItem(STORAGE_KEY) ?? '');
    } catch {
      /* Storage may be disabled. */
    }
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
          setRates(valid);
        }
        if (typeof data.currency === 'string') setDetected(data.currency);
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
      currencies: Object.keys(rates).sort(),
      formatPrice: (cents: number) => localPrice(cents, currency, rates, locale),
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
    [currency, rates, locale],
  );
  return <PriceContext.Provider value={value}>{children}</PriceContext.Provider>;
}

export function usePrices() {
  return useContext(PriceContext);
}

export function LocalPrice({ cents }: { cents: number }) {
  return <>{usePrices().formatPrice(cents)}</>;
}

export function CurrencySelector() {
  const { currency, currencies, setCurrency } = usePrices();
  return (
    <div className="space-y-2 text-xs text-slate-400">
      <label className="inline-flex items-center gap-2">
        Display currency
        <select
          className="rounded border border-surface-border bg-surface-raised px-2 py-1 text-slate-200"
          value={currency}
          onChange={(event) => setCurrency(event.target.value)}
        >
          {currencies.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      </label>
      <p>
        Converted prices marked ≈ are estimates. Stripe shows the final amount and available
        currencies before you pay, including any conversion fee.
      </p>
    </div>
  );
}
