/**
 * app/api/collection/favorite/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/collection/favorite` - star or unstar an owned copy.
 *
 * Body: `{ "userCardId": "…", "isFavorite": true }`. The copy must belong
 * to the caller; anything else is 404 (indistinguishable from missing, so
 * the route cannot probe other players' inventories).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { favoriteCollectionCopy } from '@/lib/server/collection-tools';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to favorite cards.', 401);
  }

  let body: { userCardId?: unknown; isFavorite?: unknown };
  try {
    body = (await readBody(request)) as { userCardId?: unknown; isFavorite?: unknown };
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return fail('Request body must be a JSON object.', 400);
    }
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);
  if (typeof body.isFavorite !== 'boolean') return fail('isFavorite must be a boolean.', 400);

  try {
    const updated = await favoriteCollectionCopy(userId, userCardId, body.isFavorite);
    if (updated.kind === 'not_found') return fail('You no longer have this card.', 404);
    if (updated.kind === 'locked') {
      return NextResponse.json(
        {
          error: 'Complete or cancel the auction, trade, or battle before favoriting this copy.',
          code: 'COPY_LOCKED',
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ userCardId, isFavorite: body.isFavorite });
  } catch (error) {
    console.error('[collection/favorite] failed:', error);
    return fail('Could not update the favorite.', 500);
  }
}
