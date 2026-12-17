/**
 * app/api/first-steps/dismiss/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/first-steps/dismiss` - hide the first-steps checklist.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { dismissFirstSteps } from '@/lib/server/first-steps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    await dismissFirstSteps(userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[first-steps/dismiss] failed:', error);
    return NextResponse.json({ error: 'Could not hide the checklist.' }, { status: 500 });
  }
}
