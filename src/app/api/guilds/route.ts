/**
 * app/api/guilds/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/guilds` - browse public guilds, ranked by total member score.
 *
 * Public: guilds are social proof for signed-out visitors too. The `q`
 * parameter filters by name; ranking (score, roster, name) is computed
 * server-side in `listGuilds`, which puts the guilds of a signed-in player's friends first.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { listGuilds } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = searchParams.get('q')?.trim() ?? '';

  try {
    const result = await listGuilds(search, await getCurrentUserId());
    return NextResponse.json(result);
  } catch (error) {
    console.error('[guilds] list failed:', error);
    return NextResponse.json({ error: 'Could not load guilds.' }, { status: 500 });
  }
}
