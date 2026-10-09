/**
 * app/api/guilds/list/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/guilds/list?q=…` — search the public guild directory.
 *
 * Alias of `GET /api/guilds` (same ranked payload): the spec'd discovery
 * endpoint for the Guild Hub. Public — guilds are social proof for
 * signed-out visitors too.
 */

import { NextResponse } from 'next/server';

import { listGuilds } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = searchParams.get('q')?.trim() ?? '';

  try {
    const result = await listGuilds(search);
    return NextResponse.json(result);
  } catch (error) {
    console.error('[guilds/list] failed:', error);
    return NextResponse.json({ error: 'Could not load guilds.' }, { status: 500 });
  }
}
