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
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to favourite cards.', 401);
  }

  let body: { userCardId?: unknown; isFavorite?: unknown };
  try {
    body = (await request.json()) as { userCardId?: unknown; isFavorite?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);
  if (typeof body.isFavorite !== 'boolean') return fail('isFavorite must be a boolean.', 400);

  try {
    const updated = await prisma.userCard.updateMany({
      where: { id: userCardId, userId },
      data: { isFavorite: body.isFavorite },
    });
    if (updated.count === 0) return fail('Card copy not found.', 404);
    return NextResponse.json({ userCardId, isFavorite: body.isFavorite });
  } catch (error) {
    console.error('[collection/favorite] failed:', error);
    return fail('Could not update the favourite.', 500);
  }
}
