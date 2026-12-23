/**
 * app/api/crafting/trade-up-bulk/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/crafting/trade-up-bulk` - fuse several same-tier groups in one
 * batch transaction.
 *
 * Body: `{ "userCardIds": ["…", …] }`. The whole batch must share one rarity
 * below the ceiling, in an exact multiple of that tier's price (4/6/10/15/25
 * from Common to Ultra Rare) - or the whole batch fails with nothing
 * consumed. Rewards mint per group with the same inheritance rules as the
 * single trade-up.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { tradeUpBulk, validateBulkTradeUpInput } from '@/lib/server/crafting';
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

  const parsed = validateBulkTradeUpInput(body.userCardIds);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'IDS_REQUIRED':
        return fail('userCardIds is required.', 400);
      case 'EMPTY':
        return fail('Select at least one full set to craft.', 400);
      case 'DUPLICATE_IDS':
        return fail('Each input copy may only be used once.', 400);
    }
  }

  try {
    const result = await tradeUpBulk(userId, parsed.ids);
    switch (result.kind) {
      case 'not_found':
        return fail('One of those copies no longer exists.', 404);
      case 'not_owned':
        return fail('You can only craft copies you own.', 403);
      case 'mixed_rarity':
        return fail('Every bulk batch must share one rarity.', 409, {
          code: 'MIXED_RARITY',
        });
      case 'no_higher_tier':
        return fail('Legendary copies cannot be traded up further.', 409, {
          code: 'MAX_TIER',
        });
      case 'wrong_count':
        return fail(
          `Bulk crafting needs exact multiples of ${result.expected} copies of one rarity (got ${result.actual}).`,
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
        return fail('No new cards remain at a target rarity. Open more packs first.', 409, {
          code: 'POOL_EXHAUSTED',
        });
      case 'ok':
        return NextResponse.json(
          {
            crafts: result.crafts,
            craftCount: result.crafts.length,
            consumedCount: result.consumedCount,
          },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[crafting/trade-up-bulk] failed:', error);
    return fail('Could not complete the bulk trade-up.', 500);
  }
}
