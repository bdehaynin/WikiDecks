import { NextResponse } from 'next/server';
import { refreshRotatingThemes } from '@/lib/server/rotating-themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Daily, after the catalogue import (07:17 UTC, at most an hour): rebuild the card
 * lists of the themes on sale and of next week's theme, so the Commons and
 * Uncommons imported for them that morning join them the same day.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  try {
    return NextResponse.json({ themes: await refreshRotatingThemes() });
  } catch (error) {
    console.error('[rotating-themes]', error);
    return NextResponse.json({ error: 'Could not rebuild the rotating themes.' }, { status: 500 });
  }
}
