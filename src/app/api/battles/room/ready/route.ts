/**
 * app/api/battles/room/ready/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/ready` - toggle readiness, optionally swapping
 * the fielded copy. Body: `{ "roomId": "…", "ready": true, "userCardId"? }`.
 * The host launches once every seat is ready.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { setReady } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in.', 401);
  }

  let body: { roomId?: unknown; ready?: unknown; userCardId?: unknown };
  try {
    body = (await readBody(request)) as { roomId?: unknown; ready?: unknown; userCardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const roomId = typeof body.roomId === 'string' ? body.roomId : '';
  if (!roomId) return fail('roomId is required.', 400);
  const ready = body.ready === true;
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : undefined;

  try {
    const result = await setReady(userId, roomId, ready, userCardId);
    switch (result.kind) {
      case 'not_found':
        return fail('Room not found.', 404);
      case 'not_member':
        return fail('You hold no seat in that room.', 403);
      case 'not_lobby':
        return fail('That battle already started.', 410);
      case 'not_owned':
        return fail('You can only field cards you own.', 403);
      case 'locked':
        return fail('That copy is on the auction block or fielded in another battle.', 409, {
          code: 'COPY_LOCKED',
        });
      case 'ok':
        return NextResponse.json({ roomId: result.roomId, ready: result.ready });
    }
  } catch (error) {
    console.error('[battles/room/ready] failed:', error);
    return fail('Could not update readiness.', 500);
  }
}
