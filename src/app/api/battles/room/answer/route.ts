/**
 * app/api/battles/room/answer/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/answer` - answer the live round.
 *
 * Body: `{ "roomId": "…", "roundIndex": 0, "answers": [1, 0, 3] }`. One graded row per
 * member per round (retries converge); when every seat has answered, the
 * room advances - or completes with placement purses on the final round.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { answerRound } from '@/lib/server/battles';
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
    return fail('You must be signed in to answer.', 401);
  }

  let body: { roomId?: unknown; answers?: unknown; roundIndex?: unknown };
  try {
    body = (await readBody(request)) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const roomId = typeof body.roomId === 'string' ? body.roomId : '';
  if (!roomId) return fail('roomId is required.', 400);
  if (
    typeof body.roundIndex !== 'number' ||
    !Number.isSafeInteger(body.roundIndex) ||
    body.roundIndex < 0
  ) {
    return fail('roundIndex must identify the displayed round.', 400);
  }

  try {
    const result = await answerRound(userId, roomId, body.answers, body.roundIndex);
    switch (result.kind) {
      case 'not_found':
        return fail('Room not found.', 404);
      case 'not_active':
        return fail('That battle is not running.', 410);
      case 'not_member':
        return fail('You hold no seat in that room.', 403);
      case 'no_open_round':
        return fail('There is no open round right now.', 409, { code: 'NO_OPEN_ROUND' });
      case 'bad_answers':
        return fail('answers must match the issued questions.', 400);
      case 'already_answered':
        return fail('You already answered this round.', 409, { code: 'ALREADY_ANSWERED' });
      case 'stale_round':
        return fail('That round has finished. Refresh the battle to see the current round.', 409, {
          code: 'STALE_ROUND',
        });
      case 'ok':
        return NextResponse.json(
          {
            roomId: result.roomId,
            correct: result.correct,
            points: result.points,
            score: result.score,
            advanced: result.advanced,
            completed: result.completed,
          },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[battles/room/answer] failed:', error);
    return fail('Could not grade the answers.', 500);
  }
}
