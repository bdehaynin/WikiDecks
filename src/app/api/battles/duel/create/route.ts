/**
 * app/api/battles/duel/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/duel/create` — challenge another player to a 3v3
 * tactical duel.
 *
 * Body: `{ "opponentId": "…", "deckIds": ["…", "…", "…"] }`. Three owned,
 * unlocked copies; the challenger's daily battle allowance is consumed.
 * The opponent accepts with their own deck — acceptance strikes first.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { battleLimitFor, createChallenge } from '@/lib/server/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to duel.', 401);
  }

  let body: { opponentId?: unknown; deckIds?: unknown };
  try {
    body = (await request.json()) as { opponentId?: unknown; deckIds?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const opponentId = typeof body.opponentId === 'string' ? body.opponentId : '';
  if (!opponentId) return fail('opponentId is required.', 400);

  try {
    const result = await createChallenge(
      userId,
      opponentId,
      body.deckIds,
      await battleLimitFor(userId),
    );
    switch (result.kind) {
      case 'self_challenge':
        return fail('You cannot duel yourself.', 400);
      case 'opponent_not_found':
        return fail('That player does not exist.', 404);
      case 'bad_deck':
        return fail('Field exactly 3 distinct cards.', 400);
      case 'not_owned':
        return fail('You can only field cards you own.', 403);
      case 'locked':
        return fail('A fielded copy is on the auction block.', 409, { code: 'COPY_LOCKED' });
      case 'allowance_exhausted':
        return fail(
          `Daily battle allowance used (${result.used}/${result.limit}). Resets at midnight UTC.`,
          429,
          { code: 'ALLOWANCE', used: result.used, limit: result.limit },
        );
      case 'ok':
        return NextResponse.json({ duelId: result.duelId }, { status: 201 });
    }
  } catch (error) {
    console.error('[battles/duel/create] failed:', error);
    return fail('Could not create the challenge.', 500);
  }
}
