/**
 * app/api/achievements/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/achievements` — the catalogue with the caller's unlock state.
 *
 * Signed out callers get the catalogue with everything locked: achievements
 * double as a feature tour for visitors.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getAchievementsFor } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId().catch(() => null);
  try {
    const result = await getAchievementsFor(userId);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[achievements] failed:', error);
    return NextResponse.json({ error: 'Could not load achievements.' }, { status: 500 });
  }
}
