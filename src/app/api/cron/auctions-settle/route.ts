/**
 * app/api/cron/auctions-settle/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/auctions-settle` - close expired ACTIVE auctions and the
 * battles whose turn clock ran out, catch up unpaid weekly prizes, then run the daily routine of the players
 * run by the game when BOTS_ENABLED=1 (see `lib/server/bots.ts`).
 *
 * Settlement is idempotent per auction (conditional stamps), so a retried
 * tick settles each listing at most once. `CRON_SECRET` is required in
 * every environment: a missing secret halts with 503 instead of running
 * open, and the tick must bear it as `Authorization: Bearer <secret>`.
 *
 * Every step runs even when an earlier one failed; the answer is then 500, so
 * the failure shows in the cron log instead of passing for a good run.
 */

import { NextResponse } from 'next/server';

import { settleDueAuctions } from '@/lib/server/auctions';
import { runDailyBotTick } from '@/lib/server/bots';
import { settleWeeklyPayouts } from '@/lib/server/weekly-payouts';
import { settleExpiredBattles, settleIdleParties } from '@/lib/server/wiki-battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Time the daily run may spend settling, leaving the rest to the bots' routine. */
const SETTLE_BUDGET_MS = 120_000;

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
    const failures: string[] = [];
    const first = await settleDueAuctions(new Date(), auctionId);
    const { settled } = first;
    let failedLots = first.failed;
    // One call settles a capped batch. The daily run goes on until nothing is
    // due, so a day without visitors leaves no closed lot (and no bidder's
    // coins) waiting; a batch that settles nothing also ends it.
    const stopAt = Date.now() + SETTLE_BUDGET_MS;
    let batch = settled.length;
    while (!auctionId && batch > 0 && Date.now() < stopAt) {
      const next = await settleDueAuctions(new Date());
      batch = next.settled.length;
      // A lot that failed is tried again with each batch: only the last count holds.
      failedLots = next.failed;
      settled.push(...next.settled);
    }
    if (failedLots > 0) failures.push('auctions');
    if (!auctionId) {
      try {
        // A batch that closes nothing ends it, so a battle that fails is not retried forever.
        while (Date.now() < stopAt && (await settleExpiredBattles({ take: 50 })) > 0);
        await settleIdleParties({ take: 50 });
      } catch (error) {
        console.error('[cron/auctions-settle] closing battles failed:', error);
        failures.push('battles');
      }
    }
    // Catches up last week's prizes when the Monday job failed; paid weeks are skipped.
    if (!auctionId && (await settleWeeklyPayouts()).failed) failures.push('prizes');
    // The bots' daily round rides on the full tick only (not single-auction
    // settles), and its failure never undoes or hides the settlement.
    if (!auctionId) {
      try {
        await runDailyBotTick(new Date());
      } catch (error) {
        console.error('[cron/auctions-settle] bot routine failed:', error);
        failures.push('bots');
      }
    }
    const answer = { settled, count: settled.length };
    return failures.length > 0
      ? NextResponse.json({ ...answer, failures }, { status: 500 })
      : NextResponse.json(answer);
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
