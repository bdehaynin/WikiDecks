import { NextResponse } from 'next/server';
import { countryCurrency, parseExchangeRates } from '@/lib/local-prices';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const currency = countryCurrency(request.headers.get('x-vercel-ip-country'));
  try {
    const response = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Exchange rates unavailable.');
    return NextResponse.json(
      { ...parseExchangeRates(await response.text()), currency },
      {
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  } catch {
    return NextResponse.json(
      { date: null, rates: { USD: 1 }, currency },
      {
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  }
}
