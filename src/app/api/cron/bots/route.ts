/**
 * app/api/cron/bots/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/bots` - run the bots' routine on a timer, so they keep
 * listing, bidding, opening packs and settling lots when nobody is on the
 * site. Pages that list auctions or battles still trigger it too
 * (`scheduleBotTick`); `bot_ticks` rows keep runs from overlapping, so the
 * market activity runs at most once per `BOT_ACTIVITY_INTERVAL_MS` and the
 * daily routine once a day, however often this is called.
 *
 * Vercel Hobby crons run once a day, so an outside scheduler calls this
 * every few minutes. It must bear `Authorization: Bearer <secret>`, where the
 * secret is `BOTS_TICK_SECRET` (a bot-only secret that can be handed to an
 * outside scheduler) or `CRON_SECRET`. With neither configured it halts with
 * 503 instead of running open. It does nothing while BOTS_ENABLED is off.
 */

import { timingSafeEqual } from 'node:crypto';

import { NextResponse } from 'next/server';

import { botsEnabled, runBotActivity, runDailyBotTick } from '@/lib/server/bots';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function secrets(): string[] {
  return [process.env.BOTS_TICK_SECRET, process.env.CRON_SECRET].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
}

function matches(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request: Request) {
  const allowed = secrets();
  if (allowed.length === 0) {
    return NextResponse.json({ error: 'Bot schedule is not configured.' }, { status: 503 });
  }
  const given = request.headers.get('authorization') ?? '';
  if (!allowed.some((secret) => matches(given, secret))) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }
  if (!botsEnabled()) return NextResponse.json({ skipped: 'disabled' });

  const now = new Date();
  let daily: Awaited<ReturnType<typeof runDailyBotTick>> | null = null;
  try {
    daily = await runDailyBotTick(now);
  } catch (error) {
    // The daily round failing must not stop the market activity.
    console.error('[cron/bots] daily routine failed:', error);
  }
  try {
    const activity = await runBotActivity(now);
    return NextResponse.json({ daily, activity });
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
