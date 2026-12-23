import { NextResponse } from 'next/server';
import { settleWeeklyPayouts } from '@/lib/server/weekly-payouts';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  const { failed, results } = await settleWeeklyPayouts();
  const { guilds, ...rest } = results;
  return NextResponse.json({ ...(guilds as object), ...rest }, { status: failed ? 500 : 200 });
}
