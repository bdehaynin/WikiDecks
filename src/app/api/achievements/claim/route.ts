/**
 * app/api/achievements/claim/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/achievements/claim` - grant an achievement's WikiCoins.
 *
 * Body: `{ "code": "WINS_10" }`. The threshold is re-evaluated server-side
 * (never trusted from the client); the catalogue upsert, unlock row and coin
 * credit land in one transaction, and the unique unlock pair turns a double
 * claim into a 409 instead of a double payout. Event-awarded guild codes
 * are not claimable - they land on their own.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimAchievement } from '@/lib/server/achievements';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to claim achievements.', 401);
  }

  let body: { code?: unknown };
  try {
    body = (await readBody(request)) as { code?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const code = typeof body.code === 'string' ? body.code : '';
  if (!code) return fail('code is required.', 400);

  try {
    const result = await claimAchievement(userId, code);
    switch (result.kind) {
      case 'unknown_code':
        return fail('Unknown achievement.', 404);
      case 'not_claimable':
        return fail('That achievement is awarded automatically, not claimed.', 400, {
          code: 'NOT_CLAIMABLE',
        });
      case 'not_found':
        return fail('Account no longer exists.', 401);
      case 'not_earned':
        return fail('Threshold not met yet - keep playing.', 409, { code: 'NOT_EARNED' });
      case 'already_claimed':
        return fail('Already claimed.', 409, { code: 'ALREADY_CLAIMED' });
      case 'ok':
        return NextResponse.json(
          { code: result.code, rewardWB: result.rewardWB, coins: result.coins },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[achievements/claim] failed:', error);
    return fail('Could not claim the achievement.', 500);
  }
}
