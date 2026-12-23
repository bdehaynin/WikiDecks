/**
 * app/api/collections/claims/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/collections/claims` - collect a completed set's coin reward.
 *
 * Body: `{ "category": "…" }`. The set must be 100% complete at claim time
 * (re-verified inside the transaction, so trading a card away un-completes
 * it) and unclaimed: the unique `(userId, category)` pair turns a double
 * submit into a 409 instead of a double payout, and the coins land in the
 * same transaction - immediately spendable in the Auction House.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimCategoryReward } from '@/lib/server/collections';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to claim set rewards.', 401);
  }

  let body: { category?: unknown };
  try {
    body = (await readBody(request)) as { category?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const category = typeof body.category === 'string' ? body.category.trim() : '';
  if (!category) return fail('category is required.', 400);

  try {
    const result = await claimCategoryReward(userId, category);
    switch (result.kind) {
      case 'not_found':
        return fail('No such collection set.', 404);
      case 'incomplete':
        return fail(
          `That set is ${result.owned}/${result.total} complete. Finish it to claim.`,
          409,
          { code: 'INCOMPLETE_SET', owned: result.owned, total: result.total },
        );
      case 'too_small':
        return fail(
          `Collection sets need at least ${result.minimum} cards before their reward can be claimed.`,
          409,
          { code: 'SET_TOO_SMALL', total: result.total, minimum: result.minimum },
        );
      case 'already_claimed':
        return fail('That reward was already claimed.', 409, { code: 'ALREADY_CLAIMED' });
      case 'ok':
        return NextResponse.json(
          {
            category: result.category,
            reward: result.reward,
            coins: result.coins,
            rewardTitle: result.rewardTitle,
          },
          { status: 201 },
        );
    }
  } catch (error) {
    // P2002: a concurrent claim won the race and hit the unique pair. The
    // coins were paid exactly once - report the collision, not a 500.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      return fail('That reward was already claimed.', 409, { code: 'ALREADY_CLAIMED' });
    }
    console.error('[collections/claims] failed:', error);
    return fail('Could not claim the reward.', 500);
  }
}
