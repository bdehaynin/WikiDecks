/**
 * app/api/battles/room/cancel/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/cancel` - the host dissolves a lobby.
 * Body: `{ "roomId": "…" }`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { cancelRoom } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in.', 401);

  let body: { roomId?: unknown };
  try {
    body = (await readBody(request)) as { roomId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const roomId = typeof body.roomId === 'string' ? body.roomId : '';
  if (!roomId) return fail('roomId is required.', 400);

  try {
    const result = await cancelRoom(userId, roomId);
    switch (result.kind) {
      case 'not_found':
        return fail('Room not found.', 404);
      case 'forbidden':
        return fail('Only the host can cancel.', 403);
      case 'not_lobby':
        return fail('That battle already started.', 410);
      case 'ok':
        return NextResponse.json({ roomId: result.roomId, status: 'CANCELLED' });
    }
  } catch (error) {
    console.error('[battles/room/cancel] failed:', error);
    return fail('Could not cancel the room.', 500);
  }
}
