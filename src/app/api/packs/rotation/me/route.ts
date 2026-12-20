/**
 * `GET /api/packs/rotation/me` - the signed-in player's progress on each
 * weekly themed booster on sale: how many of the theme's cards they own and
 * how many packs they opened since their last Super Rare or better from it.
 *
 * Private (no shared cache). The public half lives in `GET /api/packs/rotation`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { activeRotation } from '@/lib/packs/rotation';
import { rotatingThemeOwnedCount, superRareDryPacks } from '@/lib/server/rotating-themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const themes = await Promise.all(
      activeRotation(new Date()).map(async (entry) => {
        const [owned, dryPacks] = await Promise.all([
          rotatingThemeOwnedCount(userId, entry.theme.slug),
          superRareDryPacks(userId, entry.theme.slug),
        ]);
        return { slug: entry.theme.slug, owned, dryPacks };
      }),
    );
    return NextResponse.json({ themes }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[packs/rotation/me] failed:', error);
    return NextResponse.json({ error: 'Could not load your progress.' }, { status: 500 });
  }
}
