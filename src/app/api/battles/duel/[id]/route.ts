/**
 * app/api/battles/duel/[id]/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/battles/duel/[id]` - one duel for a participant: HP, decks,
 * spent cards, turn, winner, and the open turn's public quiz for its
 * defender only.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getTacticalDuel } from '@/lib/server/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  const { id } = await params;
  try {
    const result = await getTacticalDuel(id, userId);
    if ('error' in result) {
      return NextResponse.json(
        { error: result.error === 'not_found' ? 'Duel not found.' : 'That duel is not yours.' },
        { status: result.error === 'not_found' ? 404 : 403 },
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[battles/duel] failed:', error);
    return NextResponse.json({ error: 'Could not load the duel.' }, { status: 500 });
  }
}
