import { NextResponse } from 'next/server';
import { countryCurrency, isChargeableCurrency } from '@/lib/local-prices';
import { purchasesBlockedIn, requestCountry } from '@/lib/purchases';
import { getExchangeRates } from '@/lib/server/exchange-rates';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const country = requestCountry(request);
  const currency = countryCurrency(country);
  // Tells the client to replace buy buttons with "not available in your
  // country". The checkout routes enforce the same rule on their own.
  const purchasesBlocked = purchasesBlockedIn(country);
  const data = await getExchangeRates();
  // Only currencies a checkout can be charged in (never JPY) are offered.
  const rates = data
    ? Object.fromEntries(
        Object.entries(data.rates).filter(([code]) => isChargeableCurrency(code, data.rates)),
      )
    : null;
  return NextResponse.json(
    data
      ? { ...data, rates, currency, purchasesBlocked }
      : { date: null, rates: { USD: 1 }, currency, purchasesBlocked },
    // Rates change once a day, and every page opened asks for them. The checkout checks the price again.
    { headers: { 'Cache-Control': data ? 'private, max-age=3600' : 'private, no-store' } },
  );
}
