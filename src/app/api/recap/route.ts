/**
 * app/api/recap/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/recap` - the signed-in player's own season recap. Read-only.
 * Outside the recap season it answers 404 so the page can say so.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { isRecapSeason, recapYear } from '@/lib/season-recap';
import { loadSeasonRecap } from '@/lib/server/season-recap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  const now = new Date();
  if (!isRecapSeason(now)) {
    return NextResponse.json(
      { error: 'The season recap opens on December 1st.', code: 'NOT_IN_SEASON' },
      { status: 404 },
    );
  }
  try {
    const recap = await loadSeasonRecap(userId, recapYear(now));
    if (!recap) return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    return NextResponse.json({ recap });
  } catch (error) {
    console.error('[recap] failed to build the season recap', error);
    return NextResponse.json(
      { error: 'Could not load your recap. Try again later.' },
      { status: 500 },
    );
  }
}
