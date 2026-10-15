/**
 * app/api/cron/catalogue-grow/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/catalogue-grow[?target=N]` - mint a batch of fresh
 * Wikipedia articles into the Card catalogue.
 *
 * Exists so the catalogue can approach real Wikipedia-scale coverage
 * without waiting on organic pack-opening discovery alone (see
 * `server/pack-resolver.ts`, which mints only a handful of cards per
 * opening by design - it runs inside a purchase request). `CRON_SECRET`
 * gates this the same way as every other cron route, which also means the
 * owner can call it directly (or from an external scheduler) more often
 * than Vercel's own cron tier allows, to fast-forward a pre-launch content
 * build-up instead of waiting on the daily schedule alone.
 */

import { NextResponse } from 'next/server';

import { growCatalogue } from '@/lib/server/catalogue-growth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** New cards per tick when `target` is not supplied. */
const DEFAULT_TARGET = 400;
/** Hard ceiling regardless of what `target` asks for. */
const MAX_TARGET = 1000;
/** Leaves headroom under `maxDuration` for the response itself. */
const TIME_BUDGET_MS = 270_000;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return (request.headers.get('authorization') ?? '') === `Bearer ${secret}`;
}

function parseTarget(request: Request): number {
  const raw = new URL(request.url).searchParams.get('target');
  const parsed = raw === null ? NaN : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_TARGET;
  return Math.min(Math.max(parsed, 1), MAX_TARGET);
}

async function handle(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }

  try {
    const result = await growCatalogue(parseTarget(request), TIME_BUDGET_MS);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[cron/catalogue-grow] failed:', error);
    return NextResponse.json({ error: 'Could not grow the catalogue.' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
