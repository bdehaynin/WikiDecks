/**
 * app/api/auctions/settle/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/settle` - close expired ACTIVE auctions.
 *
 * Body (optional): `{ "auctionId": "..." }` to settle one listing, otherwise
 * every due listing (capped per call). Permissionless apart from requiring a
 * signed-in caller: settlement only moves escrowed coins to the seller and
 * transfers the copy to the highest bidder, so there is nothing for a caller
 * to steal - and letting the marketplace page trigger it keeps the board
 * fresh without a cron job.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { settleDueAuctions } from '@/lib/server/auctions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Everyone who opens the board at a close asks for the same lots: one run answers them all. */
let running: ReturnType<typeof settleDueAuctions> | null = null;

function settleBoard() {
  running ??= settleDueAuctions(new Date()).finally(() => {
    running = null;
  });
  return running;
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to settle auctions.' },
      { status: 401 },
    );
  }

  let auctionId: string | undefined;
  try {
    const text = await request.text();
    if (text.length > 0) {
      const body = JSON.parse(text) as { auctionId?: unknown };
      if (typeof body.auctionId === 'string' && body.auctionId.length > 0) {
        auctionId = body.auctionId;
      }
    }
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  try {
    const { settled } = await (auctionId
      ? settleDueAuctions(new Date(), auctionId)
      : settleBoard());
    return NextResponse.json({ settled, count: settled.length });
  } catch (error) {
    console.error('[auctions/settle] failed:', error);
    return NextResponse.json({ error: 'Could not settle auctions.' }, { status: 500 });
  }
}
