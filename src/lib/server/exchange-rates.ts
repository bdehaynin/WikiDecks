import 'server-only';

import { parseExchangeRates, type ExchangeRates } from '@/lib/local-prices';

/** ECB daily reference rates against USD; null when unavailable or stale. */
export async function getExchangeRates(): Promise<ExchangeRates | null> {
  try {
    const response = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return parseExchangeRates(await response.text());
  } catch {
    return null;
  }
}
