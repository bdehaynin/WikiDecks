/**
 * app/api/wishlist/unwant/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/wishlist/unwant` - stop wanting an article. Removing a
 * non-want still succeeds (the end state is what matters).
 *
 * Body: `{ "cardId": "…" }`. A POST (not DELETE) so the client can reuse
 * the same JSON-body helper as every other mutation.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { removeWishlist } from '@/lib/server/wishlist';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  let body: { cardId?: unknown };
  try {
    body = (await request.json()) as { cardId?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const cardId = typeof body.cardId === 'string' ? body.cardId.trim() : '';
  if (!cardId) {
    return NextResponse.json({ error: 'cardId is required.' }, { status: 400 });
  }

  try {
    const result = await removeWishlist(userId, cardId);
    return NextResponse.json({ cardId, removed: result.removed });
  } catch (error) {
    console.error('[wishlist] unwant failed:', error);
    return NextResponse.json({ error: 'Could not update your wishlist.' }, { status: 500 });
  }
}
