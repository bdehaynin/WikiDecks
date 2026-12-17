/**
 * Local-currency pricing. One-time purchases are charged in the shown
 * currency at exactly the shown amount (`chargeAmount` is used for both the
 * label and the Stripe session), so the price on screen is the price paid.
 */
export interface ExchangeRates {
  date: string;
  rates: Record<string, number>;
}

const COUNTRY_CURRENCY: Record<string, string> = {
  US: 'USD',
  CA: 'CAD',
  GB: 'GBP',
  AU: 'AUD',
  NZ: 'NZD',
  CH: 'CHF',
  LI: 'CHF',
  NO: 'NOK',
  SE: 'SEK',
  DK: 'DKK',
  IS: 'ISK',
  CZ: 'CZK',
  HU: 'HUF',
  PL: 'PLN',
  RO: 'RON',
  TR: 'TRY',
  BR: 'BRL',
  CN: 'CNY',
  HK: 'HKD',
  ID: 'IDR',
  IL: 'ILS',
  IN: 'INR',
  KR: 'KRW',
  MX: 'MXN',
  MY: 'MYR',
  PH: 'PHP',
  SG: 'SGD',
  TH: 'THB',
  ZA: 'ZAR',
  AT: 'EUR',
  BE: 'EUR',
  HR: 'EUR',
  CY: 'EUR',
  EE: 'EUR',
  FI: 'EUR',
  FR: 'EUR',
  DE: 'EUR',
  GR: 'EUR',
  IE: 'EUR',
  IT: 'EUR',
  LV: 'EUR',
  LT: 'EUR',
  LU: 'EUR',
  MT: 'EUR',
  NL: 'EUR',
  PT: 'EUR',
  SK: 'EUR',
  SI: 'EUR',
  ES: 'EUR',
  AD: 'EUR',
  MC: 'EUR',
  SM: 'EUR',
  VA: 'EUR',
  ME: 'EUR',
  XK: 'EUR',
  BG: 'EUR',
};

export function countryCurrency(country?: string | null): string | undefined {
  return country ? COUNTRY_CURRENCY[country.toUpperCase()] : undefined;
}

export function localeCurrency(locale: string): string {
  try {
    // Language alone (e.g. "en") is not evidence of a user's country.
    return countryCurrency(new Intl.Locale(locale).region) ?? 'USD';
  } catch {
    return 'USD';
  }
}

export function parseExchangeRates(xml: string, now = Date.now()): ExchangeRates {
  const date = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  const timestamp = date ? Date.parse(date) : NaN;
  if (
    !date ||
    !Number.isFinite(timestamp) ||
    now - timestamp > 7 * 86400_000 ||
    timestamp > now + 86400_000
  ) {
    throw new Error('Exchange rates are missing or stale.');
  }
  const euroRates: Record<string, number> = { EUR: 1 };
  for (const match of xml.matchAll(
    /<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]\s*\/>/g,
  )) {
    const rate = Number(match[2]);
    if (Number.isFinite(rate) && rate > 0) euroRates[match[1]!] = rate;
  }
  const usd = euroRates.USD;
  if (!usd) throw new Error('Missing USD exchange rate.');
  return {
    date,
    rates: Object.fromEntries(
      Object.entries(euroRates).map(([currency, rate]) => [currency, rate / usd]),
    ),
  };
}

/**
 * Currencies that are never offered or charged. IDR, HUF and ISK have Stripe
 * minor-unit rules that differ from the standard decimal-exponent convention;
 * JPY is excluded by policy, since purchases are not sold in Japan. Prices in
 * these currencies fall back to USD.
 */
const NOT_CHARGEABLE = new Set(['IDR', 'HUF', 'ISK', 'JPY']);

function validRate(rates: Record<string, number>, currency: string): number | null {
  const rate = rates[currency];
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null;
}

export function isChargeableCurrency(currency: string, rates: Record<string, number>): boolean {
  return (
    currency === 'USD' || (!NOT_CHARGEABLE.has(currency) && validRate(rates, currency) !== null)
  );
}

function exponent(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/** The exact amount (in the currency's minor unit) that a USD price is charged as. */
export function chargeAmount(
  usdCents: number,
  currency = 'USD',
  rates: Record<string, number> = { USD: 1 },
): { currency: string; minor: number } {
  const rate = validRate(rates, currency);
  if (currency === 'USD' || rate === null || !isChargeableCurrency(currency, rates)) {
    return { currency: 'USD', minor: usdCents };
  }
  const digits = exponent(currency);
  const minor = Math.round((usdCents / 100) * rate * 10 ** digits);
  return { currency, minor: Math.max(1, minor) };
}

/**
 * Currencies whose everyday symbol is shared with another currency this app
 * supports ($ for USD/CAD/AUD/NZD/MXN/SGD/HKD, ¥ for CNY, kr for
 * NOK/SEK/DKK) - keep the ISO code on these so the amount stays unambiguous.
 * Every other supported currency's symbol is unique on its own, so the code
 * next to it is just noise (e.g. "7.99 € EUR").
 */
const AMBIGUOUS_SYMBOL_CURRENCIES = new Set([
  'USD',
  'CAD',
  'AUD',
  'NZD',
  'MXN',
  'SGD',
  'HKD',
  'CNY',
  'NOK',
  'SEK',
  'DKK',
]);

export function localPrice(
  cents: number,
  currency = 'USD',
  rates: Record<string, number> = { USD: 1 },
  locale = 'en-US',
): string {
  const charge = chargeAmount(cents, currency, rates);
  const formatted = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: charge.currency,
  }).format(charge.minor / 10 ** exponent(charge.currency));
  return AMBIGUOUS_SYMBOL_CURRENCIES.has(charge.currency)
    ? `${formatted} ${charge.currency}`
    : formatted;
}
