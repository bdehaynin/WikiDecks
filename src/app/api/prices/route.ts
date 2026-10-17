import { NextResponse } from 'next/server';
import { countryCurrency } from '@/lib/local-prices';
import { getExchangeRates } from '@/lib/server/exchange-rates';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const currency = countryCurrency(request.headers.get('x-vercel-ip-country'));
  const data = await getExchangeRates();
  return NextResponse.json(
    data ? { ...data, currency } : { date: null, rates: { USD: 1 }, currency },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
