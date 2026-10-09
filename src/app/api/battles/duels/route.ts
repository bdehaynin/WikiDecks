/**
 * app/api/battles/duels/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/battles/duels` — the caller's tactical inbox: incoming
 * challenges, outgoing challenges and live duels with turn flags.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { listTacticalDuels } from '@/lib/server/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  try {
    return NextResponse.json(await listTacticalDuels(userId));
  } catch (error) {
    console.error('[battles/duels] failed:', error);
    return NextResponse.json({ error: 'Could not load duels.' }, { status: 500 });
  }
}
