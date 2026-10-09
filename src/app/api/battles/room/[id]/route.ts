/**
 * app/api/battles/room/[id]/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/battles/room/[id]` — lobby or live battle state: seats,
 * readiness, scores, the open round's public quiz for members, and the
 * leaderboard (with payouts once completed).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getRoom } from '@/lib/server/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId().catch(() => null);
  try {
    const result = await getRoom((await params).id, userId);
    if ('error' in result) {
      return NextResponse.json({ error: 'Room not found.' }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[battles/room] failed:', error);
    return NextResponse.json({ error: 'Could not load the room.' }, { status: 500 });
  }
}
