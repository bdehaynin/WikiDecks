/**
 * app/api/wishlist/unwant/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/wishlist/unwant` - stop wanting an article. Removing a
 * non-want still succeeds (the end state is what matters).
 *
 * Body: `{ "cardId": "…" }` or `{ "wikiTitle": "…" }`. A POST so clients can reuse
 * the same JSON-body helper as every other mutation.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { removeWishlist } from '@/lib/server/wishlist';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  let body: { cardId?: unknown; wikiTitle?: unknown };
  try {
    body = (await readBody(request)) as { cardId?: unknown; wikiTitle?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const cardId = typeof body.cardId === 'string' ? body.cardId.trim() : '';
  const wikiTitle = typeof body.wikiTitle === 'string' ? body.wikiTitle.trim() : '';
  if (!cardId && !wikiTitle) {
    return NextResponse.json({ error: 'A cardId or wikiTitle is required.' }, { status: 400 });
  }

  try {
    const result = await removeWishlist(userId, {
      ...(cardId ? { cardId } : {}),
      ...(wikiTitle ? { wikiTitle } : {}),
    });
    return NextResponse.json({
      ...(cardId ? { cardId } : {}),
      ...(wikiTitle ? { wikiTitle } : {}),
      removed: result.removed,
    });
  } catch (error) {
    console.error('[wishlist] unwant failed:', error);
    return NextResponse.json({ error: 'Could not update your wishlist.' }, { status: 500 });
  }
}
