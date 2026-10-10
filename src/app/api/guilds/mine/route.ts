/**
 * app/api/guilds/mine/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/guilds/mine` - the caller's guild with its scored roster.
 *
 * Powers the guild dashboard: roster, per-member scores, totals. `200` with
 * `{ guild: null }` when guildless - a normal state, not an error.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getMyGuild } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  try {
    const result = await getMyGuild(userId);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[guilds/mine] failed:', error);
    return NextResponse.json({ error: 'Could not load your guild.' }, { status: 500 });
  }
}
