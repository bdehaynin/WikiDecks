/**
 * app/api/crafting/trade-up/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/crafting/trade-up` - fuse N copies of one rarity into 1 of the
 * next (4 Common to Uncommon, 6 Uncommon to Rare, 10 Rare to Super Rare,
 * 15 Super Rare to Ultra Rare, 25 Ultra Rare to Legendary).
 *
 * Body: `{ "userCardIds": ["…", …] }`. Every input must be owned, share one
 * rarity below Legendary in exactly the tier's count, and sit outside auction
 * escrow and pending trades. When all inputs share a category tag the result
 * is drawn from that tag's target-rarity pool (`inheritedTag` names it);
 * otherwise from the global pool. The crafted copy rolls variants like any
 * other pull.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { tradeUp, validateTradeUpInput } from '@/lib/server/crafting';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to craft.', 401);
  }

  let body: { userCardIds?: unknown };
  try {
    body = (await readBody(request)) as { userCardIds?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = validateTradeUpInput(body.userCardIds);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'IDS_REQUIRED':
        return fail('userCardIds is required.', 400);
      case 'DUPLICATE_IDS':
        return fail('Each input copy may only be used once.', 400);
    }
  }

  try {
    const result = await tradeUp(userId, parsed.ids);
    switch (result.kind) {
      case 'not_found':
        return fail('One of those copies no longer exists.', 404);
      case 'not_owned':
        return fail('You can only craft copies you own.', 403);
      case 'mixed_rarity':
        return fail('All inputs must share one rarity.', 409, {
          code: 'MIXED_RARITY',
        });
      case 'no_higher_tier':
        return fail('Legendary copies cannot be traded up further.', 409, {
          code: 'MAX_TIER',
        });
      case 'wrong_count':
        return fail(
          `Trade-up needs exactly ${result.expected} copies of one rarity (got ${result.actual}).`,
          400,
          { code: 'WRONG_COUNT', expected: result.expected, actual: result.actual },
        );
      case 'locked':
        return fail(
          result.reason === 'IN_AUCTION'
            ? 'A copy on the auction block cannot be crafted.'
            : result.reason === 'IN_TRADE'
              ? 'A copy pinned in a pending trade cannot be crafted.'
              : result.reason === 'FAVORITE'
                ? 'Remove this card from favorites before trading it up.'
                : result.reason === 'SHOWCASE'
                  ? 'Take this card out of your showcase before trading it up.'
                  : 'A copy fielded in a battle cannot be crafted until the match ends.',
          409,
          {
            code:
              result.reason === 'IN_BATTLE'
                ? 'COPY_IN_BATTLE'
                : result.reason === 'FAVORITE'
                  ? 'COPY_FAVORITED'
                  : 'COPY_LOCKED',
          },
        );
      case 'exhausted':
        return fail('No new cards remain at the next rarity. Open more packs first.', 409, {
          code: 'POOL_EXHAUSTED',
        });
      case 'ok':
        return NextResponse.json(
          {
            reward: result.reward,
            consumedCount: result.consumedCount,
            inheritedTag: result.inheritedTag,
          },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[crafting/trade-up] failed:', error);
    return fail('Could not complete the trade-up.', 500);
  }
}
