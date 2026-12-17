/**
 * app/api/cron/reminders/route.ts
 * ---------------------------------------------------------------------------
 * `GET|POST /api/cron/reminders` - send the streak and free-pack reminders
 * (see `lib/server/reminders.ts`). Run once a day by a Vercel cron in
 * `vercel.json` at 20:00 UTC (Hobby crons fire somewhere within that hour),
 * which falls inside the evening window the streak reminder needs.
 * Deliberately not on GitHub Actions: those minutes go to the card importer.
 *
 * Idempotent: every reminder is recorded, so extra or retried ticks never
 * repeat one. Vercel sends `Authorization: Bearer <CRON_SECRET>` itself;
 * with no secret configured it answers 503 instead of running open.
 */

import { NextResponse } from 'next/server';

import { runReminders } from '@/lib/server/reminders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function handle(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if ((request.headers.get('authorization') ?? '') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }
  try {
    const sent = await runReminders(new Date());
    return NextResponse.json({ ok: true, sent });
  } catch (error) {
    console.error('[cron/reminders] failed:', error);
    return NextResponse.json({ error: 'Reminders failed.' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
