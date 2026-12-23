/**
 * app/api/battles/duel/turn/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/duel/turn` - field an unused deck card on your turn.
 *
 * Body: `{ "duelId": "…", "userCardId": "…" }`. Issues that card's quiz
 * (question count by rarity) for the defender to answer. One open turn at
 * a time; the quiz key stays server-side.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { playTurn } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
/** Room for on-demand trivia generation, which runs after the response. */
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to take a turn.', 401);
  }

  let body: { duelId?: unknown; userCardId?: unknown };
  try {
    body = (await readBody(request)) as { duelId?: unknown; userCardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const duelId = typeof body.duelId === 'string' ? body.duelId : '';
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!duelId) return fail('duelId is required.', 400);
  if (!userCardId) return fail('userCardId is required.', 400);

  try {
    const result = await playTurn(userId, duelId, userCardId);
    switch (result.kind) {
      case 'not_found':
        return fail('Duel not found.', 404);
      case 'not_active':
        return fail('That duel is not active.', 410);
      case 'forbidden':
        return fail('You are not a duelist in this match.', 403);
      case 'not_your_turn':
        return fail('Wait for your turn.', 409, { code: 'NOT_YOUR_TURN' });
      case 'turn_open':
        return fail('Answer the open turn first.', 409, { code: 'TURN_OPEN' });
      case 'not_in_deck':
        return fail('That copy is not in your duel deck.', 400);
      case 'already_used':
        return fail('That card already fought this duel.', 409, { code: 'ALREADY_USED' });
      case 'ok':
        return NextResponse.json({ duelId: result.duelId, turn: result.turn }, { status: 200 });
    }
  } catch (error) {
    console.error('[battles/duel/turn] failed:', error);
    return fail('Could not play the turn.', 500);
  }
}
