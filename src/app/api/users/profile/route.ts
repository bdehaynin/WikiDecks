/**
 * app/api/users/profile/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/profile?userId=…` - another player's public showcase.
 *
 * Same shape as `/api/profile` (one implementation, no drift) but safe to
 * link from leaderboards and guild rosters: coins and email never leave the
 * server regardless - the builder simply never selects them.
 */

import { getCurrentUserId } from '@/lib/auth/session';
import { canViewProfile } from '@/lib/server/profile-access';
import { NextResponse } from 'next/server';

import { getPlayerProfile } from '@/lib/server/profile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = new URL(request.url).searchParams.get('userId')?.trim() ?? '';
  if (!userId) {
    return NextResponse.json({ error: 'userId is required.' }, { status: 400 });
  }

  try {
    if (!(await canViewProfile(userId, await getCurrentUserId())))
      return NextResponse.json(
        { error: 'This profile is visible to friends only, or is unavailable.' },
        { status: 403 },
      );
    const { profile } = await getPlayerProfile(userId);
    if (!profile) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    return NextResponse.json({ profile });
  } catch (error) {
    console.error('[users/profile] failed:', error);
    return NextResponse.json({ error: 'Could not load that profile.' }, { status: 500 });
  }
}
