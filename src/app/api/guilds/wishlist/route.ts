/**
 * app/api/guilds/wishlist/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/wishlist` - showcase the one card you are hunting.
 *
 * Body: `{ "cardId": "…" }`. One want per member: setting a new target
 * replaces the old one, so the hub always shows the current hunt - never a
 * stale stack of wishes.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { GuildActionError, manageGuild } from '@/lib/server/guild-hub';
import { setWishlist } from '@/lib/server/guilds';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to showcase a want.', 401);
  }

  let body: { cardId?: unknown };
  try {
    body = (await readBody(request)) as { cardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const cardId = typeof body.cardId === 'string' ? body.cardId : '';
  if (!cardId) return fail('cardId is required.', 400);

  try {
    const result = await setWishlist(userId, cardId);
    switch (result.kind) {
      case 'not_member':
        return fail('Join a guild to add a card to its wishlist.', 403, { code: 'NOT_IN_GUILD' });
      case 'unknown_card':
        return fail('That card does not exist.', 404);
      case 'ok':
        return NextResponse.json(
          { cardId: result.cardId, displayTitle: result.displayTitle },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[guilds/wishlist] failed:', error);
    return fail('Could not save your request. Try again.', 500);
  }
}

export const PUT = POST;

export async function DELETE() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to remove your request.', 401);
  try {
    return NextResponse.json(await manageGuild(userId, { action: 'clear-wishlist' }));
  } catch (error) {
    if (error instanceof GuildActionError) return fail(error.message, error.status);
    console.error('[guilds/wishlist] remove failed:', error);
    return fail('Could not remove your request.', 500);
  }
}
