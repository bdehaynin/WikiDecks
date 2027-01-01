/**
 * `GET /api/packs/rotation/me` - the signed-in player's progress on each
 * weekly themed booster on sale: how many of the theme's cards they own and
 * how many packs they opened since their last Super Rare or better from it,
 * and the price they pay (half for their first pack of a theme), and which
 * theme album steps they already claimed.
 *
 * Private (no shared cache). The public half lives in `GET /api/packs/rotation`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { activeRotation, firstPackCost, toThemedPack } from '@/lib/packs/rotation';
import { themeProgress } from '@/lib/server/rotating-themes';
import { claimedThemeAlbumSteps } from '@/lib/server/theme-album';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const entries = activeRotation(new Date());
    const slugs = entries.map((entry) => entry.theme.slug);
    const [progress, claimed] = await Promise.all([
      themeProgress(userId, slugs),
      claimedThemeAlbumSteps(userId, slugs),
    ]);
    const themes = entries.map((entry) => {
      const { slug } = entry.theme;
      const mine = progress.get(slug);
      const cost = toThemedPack(entry).cost;
      return {
        slug,
        owned: mine?.owned ?? 0,
        dryPacks: mine?.dryPacks ?? 0,
        // The player's first pack of each theme costs half.
        price: mine?.opened ? cost : firstPackCost(cost),
        fullPrice: cost,
        // Album steps (card counts) already paid.
        albumClaimed: claimed.get(slug) ?? [],
      };
    });
    return NextResponse.json({ themes }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[packs/rotation/me] failed:', error);
    return NextResponse.json({ error: 'Could not load your progress.' }, { status: 500 });
  }
}
