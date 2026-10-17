import { NextResponse } from 'next/server';
import { settleGuildWeek } from '@/lib/server/guild-weekly';
import { settlePlayerWeek } from '@/lib/server/player-weekly';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  try {
    const guilds = await settleGuildWeek();
    const players = await settlePlayerWeek();
    return NextResponse.json({ ...guilds, players });
  } catch (error) {
    console.error('[guild-weekly-reset]', error);
    return NextResponse.json({ error: 'Could not settle the guild week.' }, { status: 500 });
  }
}
