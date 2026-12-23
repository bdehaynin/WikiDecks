/**
 * app/api/battles/room/launch/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/launch` - the host starts the battle.
 *
 * Body: `{ "roomId": "…" }`. Needs 2+ seats, all ready. Cards sequence in
 * random order and the first round's quiz issues immediately.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { launchRoom } from '@/lib/server/battles';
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
    return fail('You must be signed in.', 401);
  }

  let body: { roomId?: unknown };
  try {
    body = (await readBody(request)) as { roomId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const roomId = typeof body.roomId === 'string' ? body.roomId : '';
  if (!roomId) return fail('roomId is required.', 400);

  try {
    const result = await launchRoom(userId, roomId);
    switch (result.kind) {
      case 'not_found':
        return fail('Room not found.', 404);
      case 'forbidden':
        return fail('Only the host can launch.', 403);
      case 'not_lobby':
        return fail('That battle already started.', 410);
      case 'too_few':
        return fail('Need at least 2 players to launch.', 409, { code: 'TOO_FEW' });
      case 'not_ready':
        return fail('Every seat must be ready first.', 409, { code: 'NOT_READY' });
      case 'locked':
        return fail(
          'A fielded card changed or is already in another battle. Update the deck before launching.',
          409,
          { code: 'COPY_IN_BATTLE' },
        );
      case 'ok':
        return NextResponse.json({ roomId: result.roomId, rounds: result.rounds });
    }
  } catch (error) {
    console.error('[battles/room/launch] failed:', error);
    return fail('Could not launch the battle.', 500);
  }
}
