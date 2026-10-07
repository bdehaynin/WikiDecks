/**
 * app/api/auctions/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/create` — alias for `POST /api/auctions`.
 *
 * Same listing flow (tier-capped, one live listing per copy); the canonical
 * implementation lives in `lib/server/auctions.ts` so the two paths cannot
 * drift apart.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { createListing } from '@/lib/server/auctions';
import { AUCTION_MAX_DURATION_HOURS, parseListingInput } from '@/lib/auctions';
import { TIER_LIMITS } from '@/lib/pro';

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
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = parseListingInput(body);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'USER_CARD_ID_REQUIRED':
        return fail('userCardId is required.', 400);
      case 'BAD_STARTING_BID':
        return fail('startingBid must be an integer of at least 1 coin.', 400);
      case 'BAD_DURATION':
        return fail(`durationHours must be between 1 and ${AUCTION_MAX_DURATION_HOURS}.`, 400);
    }
  }

  try {
    const result = await createListing(userId, parsed.input);

    switch (result.kind) {
      case 'not_found':
        return fail('Card copy not found.', 404);
      case 'not_owned':
        return fail('You can only auction cards you own.', 403);
      case 'already_listed':
        return fail('That copy is already listed.', 409);
      case 'capped':
        return fail(
          `Listing limit reached (${result.activeCount}/${result.cap} active). ` +
            `PRO members get ${TIER_LIMITS.PRO.maxActiveAuctions} slots.`,
          403,
          { code: 'AUCTION_LIMIT', limit: result.cap, upgradeUrl: '/pro' },
        );
      case 'ok':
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
