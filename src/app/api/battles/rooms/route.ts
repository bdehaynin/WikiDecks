/**
 * app/api/battles/rooms/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/battles/rooms` — the caller's seats plus pending room invites.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { listMyRooms } from '@/lib/server/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  try {
    return NextResponse.json(await listMyRooms(userId));
  } catch (error) {
    console.error('[battles/rooms] failed:', error);
    return NextResponse.json({ error: 'Could not load rooms.' }, { status: 500 });
  }
}
