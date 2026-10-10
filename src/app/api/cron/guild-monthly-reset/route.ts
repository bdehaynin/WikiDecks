/**
 * app/api/cron/guild-monthly-reset/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/cron/guild-monthly-reset` - settle last month's guild board.
 *
 * Pays the top guilds' vaults from the seasonal schedule, zeroes every
 * board, and records the season. Idempotent per month: a retried tick finds
 * its season row and reports it instead of paying twice.
 *
 * Auth: when `CRON_SECRET` is set (Vercel cron sends it as
 * `Authorization: Bearer <secret>`), the tick must bear it. Unset means a
 * dev machine - the tick runs bare, like every other local route.
 */

import { NextResponse } from 'next/server';

import { runMonthlyReset } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  return (request.headers.get('authorization') ?? '') === `Bearer ${secret}`;
}

async function handle(request: Request) {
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
