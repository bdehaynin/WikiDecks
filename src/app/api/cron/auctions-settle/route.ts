/**
 * app/api/cron/auctions-settle/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/auctions-settle` - close expired ACTIVE auctions, then
 * list Quill the Merchant's daily house lots (once per UTC day; see
 * `lib/server/house-auctions.ts`).
 *
 * Settlement is idempotent per auction (conditional stamps), so a retried
 * tick settles each listing at most once. `CRON_SECRET` is required in
 * every environment: a missing secret halts with 503 instead of running
 * open, and the tick must bear it as `Authorization: Bearer <secret>`.
 */

import { NextResponse } from 'next/server';

import { settleDueAuctions } from '@/lib/server/auctions';
import { listDailyHouseLots } from '@/lib/server/house-auctions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return (request.headers.get('authorization') ?? '') === `Bearer ${secret}`;
}

async function handle(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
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
    const { settled } = await settleDueAuctions(new Date(), auctionId);
    // The daily lots ride on the full tick only (not single-auction
    // settles), and their failure never undoes or hides the settlement.
    let houseLots: number | null = null;
    if (!auctionId) {
      try {
        houseLots = (await listDailyHouseLots(new Date())).listed.length;
      } catch (error) {
        console.error('[cron/auctions-settle] house lots failed:', error);
      }
    }
    return NextResponse.json({ settled, count: settled.length, houseLots });
  } catch (error) {
    console.error('[cron/auctions-settle] failed:', error);
    return NextResponse.json({ error: 'Could not settle auctions.' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
