/**
 * app/api/cron/bots/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/bots` - the bots' market round once a day (Vercel cron,
 * see `vercel.json`), so they still list, bid, open packs and settle lots on
 * a day nobody visits. Pages that list auctions or battles still trigger it
 * too (`scheduleBotTick`); `bot_ticks` rows keep runs from overlapping, so
 * the market activity runs at most once per `BOT_ACTIVITY_INTERVAL_MS` and
 * the daily routine once a day, however often this is called. The daily
 * routine also rides on `/api/cron/auctions-settle`; calling it here again is
 * a no-op once it ran, and a retry if it failed there.
 *
 * Like every cron, it needs `CRON_SECRET` (Vercel sends it as
 * `Authorization: Bearer <secret>`): a missing secret halts with 503 instead
 * of running open. It does nothing while BOTS_ENABLED is off.
 */

import { timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

import { botsEnabled, runBotActivity, runDailyBotTick } from '@/lib/server/bots';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorized(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  }
  if (!authorized(request.headers.get('authorization') ?? '', secret)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }
  if (!botsEnabled()) return NextResponse.json({ skipped: 'disabled' });

  const now = new Date();
  let daily: Awaited<ReturnType<typeof runDailyBotTick>> | null = null;
  let dailyFailed = false;
  try {
    daily = await runDailyBotTick(now);
  } catch (error) {
    // The daily round failing must not stop the market activity, only show in the answer.
    dailyFailed = true;
    console.error('[cron/bots] daily routine failed:', error);
  }
  try {
    const activity = await runBotActivity(now);
    return NextResponse.json({ daily, activity }, { status: dailyFailed ? 500 : 200 });
  } catch (error) {
    console.error('[cron/bots] market activity failed:', error);
    return NextResponse.json({ error: 'Bot activity failed.' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
