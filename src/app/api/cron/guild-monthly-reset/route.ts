/**
 * app/api/cron/guild-monthly-reset/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/cron/guild-monthly-reset` - settle last month's guild board.
 *
 * Pays the top guilds' vaults from the seasonal schedule, zeroes every
 * board, and records the season. Idempotent per month: a retried tick finds
 * its season row and reports it instead of paying twice.
 *
 * Auth: `CRON_SECRET` is required in every environment. Vercel cron sends
 * it as `Authorization: Bearer <secret>`; a missing secret halts with 503
 * instead of running open, so a misconfigured deploy fails safe rather
 * than letting anyone settle the season.
 */

import { NextResponse } from 'next/server';

import { runMonthlyReset } from '@/lib/server/guilds';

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
  try {
    const result = await runMonthlyReset();
    return NextResponse.json(result);
  } catch (error) {
    console.error('[cron/guild-monthly-reset] failed:', error);
    return NextResponse.json({ error: 'Could not settle the season.' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
