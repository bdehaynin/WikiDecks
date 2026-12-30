import { NextResponse } from 'next/server';
import { isChargeableCurrency } from '@/lib/local-prices';
import { purchasesBlockedIn, requestCountry } from '@/lib/purchases';
import { getExchangeRates } from '@/lib/server/exchange-rates';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // Tells the client to replace buy buttons with "not available in your
  // country". The checkout routes enforce the same rule on their own.
  const purchasesBlocked = purchasesBlockedIn(requestCountry(request));
  const data = await getExchangeRates();
  // Only currencies a checkout can be charged in (never JPY) are offered.
  const rates = data
    ? Object.fromEntries(
        Object.entries(data.rates).filter(([code]) => isChargeableCurrency(code, data.rates)),
      )
    : null;
  return NextResponse.json(
    data
      ? { ...data, rates, purchasesBlocked }
      : { date: null, rates: { USD: 1 }, purchasesBlocked },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
