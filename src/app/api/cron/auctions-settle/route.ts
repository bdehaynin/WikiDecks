/**
 * app/api/cron/auctions-settle/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/auctions-settle` - close expired ACTIVE auctions and the
 * battles whose turn clock ran out, catch up unpaid weekly prizes, delete reports
 * closed a year ago, then run the daily routine of the players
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
import { closeEverythingDue } from '@/lib/server/close-due';
import { forgetOldFeedback } from '@/lib/server/feedback';
import { forgetOldReports } from '@/lib/server/reports';
import { settleWeeklyPayouts } from '@/lib/server/weekly-payouts';
import { settleIdleParties } from '@/lib/server/wiki-battles';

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
    if (auctionId) {
      const { settled, failed } = await settleDueAuctions(new Date(), auctionId);
      const answer = { settled, count: settled.length };
      return failed > 0
        ? NextResponse.json({ ...answer, failures: ['auctions'] }, { status: 500 })
        : NextResponse.json(answer);
    }
    const { settled, failures } = await closeEverythingDue();
    try {
      await settleIdleParties({ take: 50 });
    } catch (error) {
      console.error('[cron/auctions-settle] closing groups failed:', error);
      failures.push('groups');
    }
    // Catches up last week's prizes when the Monday job failed; paid weeks are skipped.
    if ((await settleWeeklyPayouts()).failed) failures.push('prizes');
    try {
      await forgetOldReports();
      await forgetOldFeedback();
    } catch (error) {
      console.error('[cron/auctions-settle] old reports not deleted:', error);
      failures.push('reports');
    }
    // The bots' daily round rides on the full tick only (not single-auction
    // settles), and its failure never undoes or hides the settlement.
    try {
      await runDailyBotTick(new Date());
    } catch (error) {
      console.error('[cron/auctions-settle] bot routine failed:', error);
      failures.push('bots');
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
