/** Display-only estimates. Checkout always calculates the final payment quote. */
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
  JP: 'JPY',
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

export function localPrice(
  cents: number,
  currency = 'USD',
  rates: Record<string, number> = { USD: 1 },
  locale = 'en-US',
): string {
  const rate = rates[currency];
  const supported = typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
  const actualCurrency = supported ? currency : 'USD';
  const amount = (cents / 100) * (supported ? rate : 1);
  const formatted = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: actualCurrency,
  }).format(amount);
  return `${actualCurrency === 'USD' ? '' : '≈ '}${formatted} ${actualCurrency}`;
}
