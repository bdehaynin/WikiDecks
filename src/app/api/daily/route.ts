/**
 * app/api/daily/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/daily` - the caller's check-in streak and the card of the day.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getDailyCheckIn } from '@/lib/server/daily-check-in';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to check in.' }, { status: 401 });
  }
  try {
    const view = await getDailyCheckIn(userId);
    if (!view) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    return NextResponse.json(view);
  } catch (error) {
    console.error('[daily] failed:', error);
    return NextResponse.json({ error: 'Could not load the daily check-in.' }, { status: 500 });
  }
}
