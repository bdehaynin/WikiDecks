/**
 * app/api/trades/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/trades` - the caller's trades in three buckets: `incoming`
 * (awaiting their decision), `outgoing` (awaiting the other side) and
 * `history` (settled, newest first). `?historyOffset=30` returns the next page
 * of the history alone. `matches` names friends a trade would suit.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { listTradeHistory, listTrades } from '@/lib/server/trades';
import { tradeMatches } from '@/lib/server/trade-matches';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request?: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to view trades.' }, { status: 401 });
  }

  try {
    const offset = Number(
      request ? new URL(request.url).searchParams.get('historyOffset') : Number.NaN,
    );
    if (Number.isInteger(offset) && offset > 0 && offset <= 1_000_000) {
      return NextResponse.json(await listTradeHistory(userId, offset));
    }
    const [result, matches] = await Promise.all([
      listTrades(userId),
      tradeMatches(userId).catch((error: unknown) => {
        // Only a suggestion: the trades themselves must still show.
        console.error('[trades] matches failed:', error);
        return [];
      }),
    ]);
    return NextResponse.json({ ...result, matches });
  } catch (error) {
    console.error('[trades] list failed:', error);
    return NextResponse.json({ error: 'Could not load trades.' }, { status: 500 });
  }
}
