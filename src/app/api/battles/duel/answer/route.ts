/**
 * app/api/battles/duel/answer/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/duel/answer` - answer the open turn as the defender.
 *
 * Body: `{ "duelId": "…", "answers": [0, 2, 1] }`. Damage is the
 * attacker's ATK × wrong / total; a knockout or a spent board ends the duel and
 * mints the purses. Otherwise the attack passes to you.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { answerTurn } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to answer.', 401);
  }

  let body: { duelId?: unknown; answers?: unknown; attackUserCardId?: unknown };
  try {
    body = (await readBody(request)) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const duelId = typeof body.duelId === 'string' ? body.duelId : '';
  if (!duelId) return fail('duelId is required.', 400);
  if (typeof body.attackUserCardId !== 'string' || !body.attackUserCardId) {
    return fail('attackUserCardId must identify the displayed attack.', 400);
  }

  try {
    const result = await answerTurn(userId, duelId, body.answers, body.attackUserCardId);
    switch (result.kind) {
      case 'not_found':
        return fail('Duel not found.', 404);
      case 'not_active':
        return fail('That duel is not active.', 410);
      case 'forbidden':
        return fail('You are not a duelist in this match.', 403);
      case 'not_defender':
        return fail('Only the defender answers the open turn.', 403);
      case 'no_open_turn':
        return fail('There is no open turn to answer.', 409, { code: 'NO_OPEN_TURN' });
      case 'stale_turn':
        return fail('That attack has finished. Refresh the duel to see the current attack.', 409, {
          code: 'STALE_TURN',
        });
      case 'bad_answers':
        return fail('answers must match the issued questions.', 400);
      case 'ok':
        return NextResponse.json({ duelId: result.duelId, turn: result.turn }, { status: 200 });
    }
  } catch (error) {
    console.error('[battles/duel/answer] failed:', error);
    return fail('Could not grade the answers.', 500);
  }
}
