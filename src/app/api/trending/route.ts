/**
 * app/api/trending/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/trending` - today's trending articles that are cards in the
 * game, with whether the signed-in player owns each one.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { trendingCardsFor } from '@/lib/server/trending';
import { TRENDING_WIN_BONUS } from '@/lib/trending';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const userId = await getCurrentUserId();
    return NextResponse.json({
      bonus: TRENDING_WIN_BONUS,
      articles: await trendingCardsFor(userId, 50),
    });
  } catch (error) {
    console.error('[trending] failed:', error);
    return NextResponse.json({ error: 'Could not load trending cards.' }, { status: 500 });
  }
}
