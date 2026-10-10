/**
 * app/api/battles/room/join/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/join` - take a lobby seat with one fielded copy.
 *
 * Body: `{ "code": "WK-XXXX", "userCardId": "…" }`. Codes normalise
 * (`wk 89a2` works); lobbies cap at 15. Joining consumes the daily battle
 * allowance - a seat is a commitment, not a preview.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { battleLimitFor, joinRoom } from '@/lib/server/battles';
import { normaliseRoomCode } from '@/lib/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to join a battle.', 401);
  }

  let body: { code?: unknown; userCardId?: unknown };
  try {
    body = (await request.json()) as { code?: unknown; userCardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const code = normaliseRoomCode(body.code);
  if (!code) return fail('A valid room code looks like WK-89A2.', 400);
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);

  try {
    const result = await joinRoom(userId, code, userCardId, await battleLimitFor(userId));
    switch (result.kind) {
      case 'not_found':
        return fail('No lobby uses that code.', 404);
      case 'not_lobby':
        return fail('That battle already started.', 410);
      case 'full':
        return fail('That lobby is full (15 players).', 409, { code: 'ROOM_FULL' });
      case 'already_joined':
        return fail('You already hold a seat here.', 409, { code: 'ALREADY_JOINED' });
      case 'not_owned':
        return fail('You can only field cards you own.', 403);
      case 'locked':
        return fail('That copy is on the auction block.', 409, { code: 'COPY_LOCKED' });
      case 'allowance_exhausted':
        return fail(
          `Daily battle allowance used (${result.used}/${result.limit}). Resets at midnight UTC.`,
          429,
          { code: 'ALLOWANCE', used: result.used, limit: result.limit },
        );
      case 'ok':
        return NextResponse.json({ roomId: result.roomId }, { status: 200 });
    }
  } catch (error) {
    console.error('[battles/room/join] failed:', error);
    return fail('Could not join the room.', 500);
  }
}
