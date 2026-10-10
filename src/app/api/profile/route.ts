/**
 * app/api/profile/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/profile` - the caller's showcase: level, lifetime stats,
 * top-5 cards and catalogue completion.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getPlayerProfile } from '@/lib/server/profile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to see your profile.' },
      { status: 401 },
    );
  }

  try {
    const { profile } = await getPlayerProfile(userId);
    if (!profile) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }
    return NextResponse.json({ profile });
  } catch (error) {
    console.error('[profile] failed:', error);
    return NextResponse.json({ error: 'Could not load the profile.' }, { status: 500 });
  }
}
