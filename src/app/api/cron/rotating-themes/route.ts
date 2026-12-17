import { NextResponse } from 'next/server';
import { guildWeek } from '@/lib/guilds';
import { ensureContest } from '@/lib/server/contests';
import { refreshRotatingThemes } from '@/lib/server/rotating-themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Daily, after the catalogue import (07:17 UTC, at most an hour): rebuild the card
 * lists of the themes on sale and of next week's theme, so the Commons and
 * Uncommons imported for them that morning join them the same day.
 *
 * The only place the lists are built: the shop and pack opening never rebuild
 * one (each scans the whole catalogue, 14-56 s). After a deploy that adds or
 * changes a theme on sale, run this job by hand from the Vercel project's
 * Cron Jobs settings.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  // Trends contest weeks: fold in today's Wikipedia trends even on a day
  // nobody opens the leaderboard. Best-effort, never blocks the rebuild.
  const contest = await ensureContest(guildWeek())
    .then((row) => ({ week: row.weekKey, trendingTitles: row.trendingTitles.length }))
    .catch((error: unknown) => {
      console.error('[rotating-themes] contest trends failed:', error);
      return null;
    });
  try {
    return NextResponse.json({ themes: await refreshRotatingThemes(), contest });
  } catch (error) {
    console.error('[rotating-themes]', error);
    return NextResponse.json({ error: 'Could not rebuild the rotating themes.' }, { status: 500 });
  }
}
