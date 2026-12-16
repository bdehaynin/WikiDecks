/**
 * app/api/first-steps/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/first-steps` - the caller's guided first steps.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getFirstSteps } from '@/lib/server/first-steps';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const view = await getFirstSteps(userId);
    if (!view) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    return NextResponse.json(view);
  } catch (error) {
    console.error('[first-steps] failed:', error);
    return NextResponse.json({ error: 'Could not load your first steps.' }, { status: 500 });
  }
}
