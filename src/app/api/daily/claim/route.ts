/**
 * app/api/daily/claim/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/daily/claim` - check in for today and collect the streak reward.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimDailyCheckIn } from '@/lib/server/daily-check-in';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to check in.' }, { status: 401 });
  }
  try {
    const result = await claimDailyCheckIn(userId);
    if (!result.ok) {
      const message =
        result.code === 'NOT_FOUND'
          ? 'Account not found.'
          : 'You already checked in today. Come back tomorrow.';
      return NextResponse.json(
        { error: message, code: result.code },
        { status: result.code === 'NOT_FOUND' ? 404 : 409 },
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[daily/claim] failed:', error);
    return NextResponse.json({ error: 'Could not check in. Please try again.' }, { status: 500 });
  }
}
