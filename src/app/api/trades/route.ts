/**
 * app/api/trades/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/trades` - the caller's trades in three buckets: `incoming`
 * (awaiting their decision), `outgoing` (awaiting the other side) and
 * `history` (settled, newest first).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { listTrades } from '@/lib/server/trades';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to view trades.' }, { status: 401 });
  }

  try {
    const result = await listTrades(userId);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[trades] list failed:', error);
    return NextResponse.json({ error: 'Could not load trades.' }, { status: 500 });
  }
}
