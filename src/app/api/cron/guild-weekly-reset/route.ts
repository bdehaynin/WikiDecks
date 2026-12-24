import { NextResponse } from 'next/server';
import { closeEverythingDue } from '@/lib/server/close-due';
import { settleWeeklyPayouts } from '@/lib/server/weekly-payouts';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  let closing: string[];
  try {
    closing = (await closeEverythingDue()).failures;
  } catch (error) {
    console.error('[cron/guild-weekly-reset] closing lots and battles failed:', error);
    closing = ['closing'];
  }
  const { failed, results } = await settleWeeklyPayouts();
  const { guilds, ...rest } = results;
  return NextResponse.json(
    { ...(guilds as object), ...rest },
    { status: failed || closing.length > 0 ? 500 : 200 },
  );
}
