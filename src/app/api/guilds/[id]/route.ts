/**
 * app/api/guilds/[id]/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/guilds/[id]` — inspect one guild: roster, vault balance,
 * monthly points and every active wishlist want.
 *
 * Public — the hub preview must render for visitors — but `myRole` resolves
 * only for signed-in members, so guests never learn anything membership
 * alone would reveal.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getGuildDetail } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  try {
    const result = await getGuildDetail((await params).id, userId);
    if ('error' in result) {
      return NextResponse.json({ error: 'Guild not found.' }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[guilds/[id]] failed:', error);
    return NextResponse.json({ error: 'Could not load the guild.' }, { status: 500 });
  }
}
