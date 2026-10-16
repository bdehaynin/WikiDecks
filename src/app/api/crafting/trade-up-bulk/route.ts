import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { tradeUpBulk, validateBulkTradeUpInput } from '@/lib/server/crafting';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('Sign in to trade up cards.', 401);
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
        return fail('Choose the cards you want to trade up.', 400);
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
        return fail('Your collection has changed. Choose your cards again.', 409, {
          code: 'COLLECTION_CHANGED',
        });
      case 'not_owned':
        return fail('Choose cards from your own collection.', 403);
      case 'mixed_rarity':
        return fail('Choose cards of the same rarity.', 409, {
          code: 'MIXED_RARITY',
        });
      case 'no_higher_tier':
        return fail('Legendary copies cannot be traded up further.', 409, {
          code: 'MAX_TIER',
        });
      case 'wrong_count':
        return fail(`Choose complete sets of ${result.expected} cards of the same rarity.`, 400, {
          code: 'WRONG_COUNT',
          expected: result.expected,
          actual: result.actual,
        });
      case 'locked':
        return fail(
          result.reason === 'FAVORITE'
            ? 'Remove a card from favorites before trading it up.'
            : result.reason === 'IN_AUCTION'
              ? 'A card listed for auction cannot be traded up.'
              : result.reason === 'IN_TRADE'
                ? 'A card offered in a pending trade cannot be traded up.'
                : 'Wait until the battle ends before trading up this card.',
          409,
          { code: result.reason === 'IN_BATTLE' ? 'COPY_IN_BATTLE' : 'COPY_LOCKED' },
        );
      case 'too_large':
        return fail(`Exchange up to ${result.maxCrafts} sets at a time.`, 400, {
          code: 'BATCH_TOO_LARGE',
        });
      case 'exhausted':
        return fail(
          'We could not load your rewards. Your cards have not been exchanged. Please try again.',
          409,
          {
            code: 'POOL_EXHAUSTED',
          },
        );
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
