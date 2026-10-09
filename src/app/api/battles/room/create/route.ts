/**
 * app/api/battles/room/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/create` — open a group-battle lobby.
 *
 * Body: `{ "userCardId": "…" }`. The host fields one copy up front and
 * takes the first seat; the response code (`WK-XXXX`) is the join key.
 * The host's daily battle allowance is consumed.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { battleLimitFor, createRoom } from '@/lib/server/battles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to host a battle.', 401);
  }

  let body: { userCardId?: unknown };
  try {
    body = (await request.json()) as { userCardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);

  try {
    const result = await createRoom(userId, userCardId, await battleLimitFor(userId));
    switch (result.kind) {
      case 'not_owned':
        return fail('You can only field cards you own.', 403);
      case 'locked':
        return fail('That copy is unavailable (or the lobby gods collided — retry).', 409, {
          code: 'COPY_LOCKED',
        });
      case 'allowance_exhausted':
        return fail(
          `Daily battle allowance used (${result.used}/${result.limit}). Resets at midnight UTC.`,
          429,
          { code: 'ALLOWANCE', used: result.used, limit: result.limit },
        );
      case 'ok':
        return NextResponse.json({ roomId: result.roomId, code: result.code }, { status: 201 });
    }
  } catch (error) {
    console.error('[battles/room/create] failed:', error);
    return fail('Could not create the room.', 500);
  }
}
