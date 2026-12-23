/**
 * app/api/wishlist/want/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/wishlist/want` - want an article on your public wishlist.
 *
 * Body: `{ "cardId": "…" }`. Idempotent: re-wanting the same article
 * resolves to the existing row instead of conflicting.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { addWishlist } from '@/lib/server/wishlist';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  let body: { cardId?: unknown };
  try {
    body = (await readBody(request)) as { cardId?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const cardId = typeof body.cardId === 'string' ? body.cardId.trim() : '';
  if (!cardId) {
    return NextResponse.json({ error: 'cardId is required.' }, { status: 400 });
  }

  try {
    const result = await addWishlist(userId, cardId);
    if (!result.ok) {
      return NextResponse.json({ error: 'Unknown card.' }, { status: 404 });
    }
    return NextResponse.json(
      { cardId: result.card.cardId, displayTitle: result.card.displayTitle },
      { status: 201 },
    );
  } catch (error) {
    console.error('[wishlist] want failed:', error);
    return NextResponse.json({ error: 'Could not update your wishlist.' }, { status: 500 });
  }
}
