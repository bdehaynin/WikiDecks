/**
 * app/api/battles/room/invite/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/invite` - invite a player to a lobby.
 *
 * Body: `{ "roomId": "…", "inviteeId": "…" }`. Any seated member may
 * invite; re-invites after a decline reopen as PENDING. The invitee is
 * notified through the header bell.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { inviteToRoom } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to invite.', 401);
  }

  let body: { roomId?: unknown; inviteeId?: unknown };
  try {
    body = (await readBody(request)) as { roomId?: unknown; inviteeId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const roomId = typeof body.roomId === 'string' ? body.roomId : '';
  const inviteeId = typeof body.inviteeId === 'string' ? body.inviteeId : '';
  if (!roomId) return fail('roomId is required.', 400);
  if (!inviteeId) return fail('inviteeId is required.', 400);

  try {
    const result = await inviteToRoom(userId, roomId, inviteeId);
    switch (result.kind) {
      case 'not_found':
        return fail('Room not found.', 404);
      case 'not_lobby':
        return fail('That battle already started.', 410);
      case 'forbidden':
        return fail('Only seated members can invite.', 403);
      case 'invitee_not_found':
        return fail('That player does not exist.', 404);
      case 'self_invite':
        return fail('You cannot invite yourself.', 400);
      case 'already_member':
        return fail('They already hold a seat here.', 409, { code: 'ALREADY_MEMBER' });
      case 'ok':
        return NextResponse.json({ inviteId: result.inviteId }, { status: 201 });
    }
  } catch (error) {
    console.error('[battles/room/invite] failed:', error);
    return fail('Could not send the invite.', 500);
  }
}
