/**
 * app/api/gifts/pro/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/gifts/pro` - PRO gifts the signed-in player has not opened yet.
 * The app shell shows them as a surprise popup, then marks them revealed via
 * `POST /api/gifts/pro/reveal`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { pendingGiftReveals } from '@/lib/server/pro-gifts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ gifts: [] });
  try {
    return NextResponse.json({ gifts: await pendingGiftReveals(userId) });
  } catch (error) {
    console.error('[gifts/pro] failed:', error);
    return NextResponse.json({ error: 'Could not load gifts.' }, { status: 500 });
  }
}
