/**
 * app/api/crafting/trade-up-bulk/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/crafting/trade-up-bulk` — fuse several groups of five in one
 * batch transaction.
 *
 * Body: `{ "userCardIds": ["…", ×5, ×10, …] }`. Ids chunk in order; every
 * group must be tier-uniform and below the ceiling, or the whole batch
 * fails with nothing consumed. Rewards mint per group with the same
 * inheritance rules as the single trade-up.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { tradeUpBulk, validateBulkTradeUpInput, TRADE_UP_INPUT_COUNT } from '@/lib/server/crafting';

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
    body = (await request.json()) as { userCardIds?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = validateBulkTradeUpInput(body.userCardIds);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'IDS_REQUIRED':
        return fail('userCardIds is required.', 400);
      case 'EMPTY':
        return fail('Select at least five copies to craft.', 400);
      case 'DUPLICATE_IDS':
        return fail('Each input copy may only be used once.', 400);
      case 'NOT_MULTIPLE':
        return fail(`Bulk crafting needs multiples of ${TRADE_UP_INPUT_COUNT} copies.`, 400);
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
        return fail('Every group of five must share one rarity tier.', 409, {
          code: 'MIXED_RARITY',
        });
      case 'no_higher_tier':
        return fail('Legendary copies cannot be traded up further.', 409, {
          code: 'MAX_TIER',
        });
      case 'locked':
        return fail(
          result.reason === 'IN_AUCTION'
            ? 'A copy on the auction block cannot be crafted.'
            : 'A copy pinned in a pending trade cannot be crafted.',
          409,
          { code: 'COPY_LOCKED' },
        );
      case 'exhausted':
        return fail('No new cards remain at a target tier. Open more packs first.', 409, {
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
