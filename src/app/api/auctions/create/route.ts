/**
 * app/api/auctions/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/create` - alias for `POST /api/auctions`.
 *
 * Same listing flow (tier-capped, one live listing per copy); the canonical
 * implementation lives in `lib/auctions/engine.ts` so the two paths cannot
 * drift apart.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { createAuction } from '@/lib/auctions/engine';
import { AUCTION_MAX_DURATION_HOURS, parseListingInput } from '@/lib/auctions';
import { TIER_LIMITS } from '@/lib/pro';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to list an auction.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  // Spec alias: `startingPrice` is the seller's reserve, same as
  // `startingBid`. Normalise before the shared parser runs.
  const normalised =
    body.startingBid === undefined && body.minBid === undefined && body.startingPrice !== undefined
      ? { ...body, startingBid: body.startingPrice }
      : body;
  const parsed = parseListingInput(normalised);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'USER_CARD_ID_REQUIRED':
        return fail('userCardId is required.', 400);
      case 'BAD_STARTING_BID':
        return fail('startingBid must be an integer between 1 and 99999 WikiCoins.', 400);
      case 'BAD_BUYOUT':
        return fail(
          'The Buy now price must be at least 20% above the starting price, and at most 2,147,483,647 WikiCoins.',
          400,
        );
      case 'BAD_DURATION':
        return fail(
          `durationHours must be at least 1/6 (10 minutes) and at most ${AUCTION_MAX_DURATION_HOURS}.`,
          400,
        );
    }
  }

  try {
    const result = await createAuction({
      sellerId: userId,
      userCardId: parsed.input.userCardId,
      startingPrice: parsed.input.startingBid,
      buyoutPrice: parsed.input.buyoutPrice,
      durationHours: parsed.input.durationHours,
    });

    switch (result.kind) {
      case 'invalid':
        // Unreachable: the shared parser above already accepted this body.
        return fail('Invalid listing parameters.', 400);
      case 'not_found':
        return fail('You no longer have this card.', 404);
      case 'not_owned':
        return fail('You can only auction cards you own.', 403);
      case 'favorite_locked':
        return fail('Remove this card from favorites before listing it.', 409, {
          code: 'COPY_FAVORITED',
        });
      case 'battle_locked':
        return fail('This card is in a battle. You can sell it when the battle ends.', 409, {
          code: 'COPY_IN_BATTLE',
          userCardId: parsed.input.userCardId,
        });
      case 'already_listed':
        return fail('That copy is already listed.', 409);
      case 'capped':
        return fail(
          `Listing limit reached (${result.activeCount}/${result.cap} active).` +
            (result.cap < TIER_LIMITS.PRO.maxActiveAuctions
              ? ` PRO members get ${TIER_LIMITS.PRO.maxActiveAuctions} slots.`
              : ''),
          403,
          { code: 'AUCTION_LIMIT', limit: result.cap, upgradeUrl: '/pro' },
        );
      case 'ok':
        await notePlayed(userId);
        return NextResponse.json(
          {
            auction: {
              ...result.auction,
              expiresAt: result.auction.expiresAt.toISOString(),
            },
            activeLimit: result.cap,
          },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[auctions/create] failed:', error);
    return fail('Could not create the auction.', 500);
  }
}
