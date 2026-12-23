import { NextResponse } from 'next/server';
import { refreshRotatingThemes } from '@/lib/server/rotating-themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Every rebuild must end by then. Vercel stops the job at maxDuration; the
 * margin lets the last rebuild be cut off by the database and the answer go
 * out, instead of the whole job being killed mid-theme.
 */
const BUDGET_MS = 240_000;

/**
 * Daily (vercel.json): rebuild the card lists of next week's theme and of the
 * themes on sale, so the cards imported for them join them the same day. A
 * second run in the evening only builds the lists the morning run did not
 * reach; a list built in the last 20 hours with the same rules is skipped.
 *
 * The only place the lists are built: the shop and pack opening never rebuild
 * one. After a deploy that adds or changes a theme on sale, run this job by
 * hand from the Vercel project's Cron Jobs settings (changed rules are always
 * rebuilt). `?force=1` rebuilds every list, fresh or not.
 */
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET)
    return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  try {
    const themes = await refreshRotatingThemes(new Date(), {
      deadline: Date.now() + BUDGET_MS,
      force: new URL(request.url).searchParams.get('force') === '1',
    });
    const late = themes.filter((theme) => theme.status === 'out-of-time');
    if (late.length > 0) {
      // Their old lists stay on sale; the evening run builds them.
      console.warn(
        '[rotating-themes] out of time, not rebuilt:',
        late.map((theme) => theme.slug).join(', '),
      );
    }
    return NextResponse.json({ themes });
  } catch (error) {
    console.error('[rotating-themes]', error);
    return NextResponse.json({ error: 'Could not rebuild the rotating themes.' }, { status: 500 });
  }
}
