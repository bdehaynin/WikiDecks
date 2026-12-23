/**
 * app/api/battles/room/invite/answer/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/room/invite/answer` - answer a room invite.
 *
 * Body: `{ "inviteId": "…", "accept": true, "userCardId"?: "…" }`. Accepting
 * seats the invitee with the fielded copy (and consumes their daily battle
 * allowance); declining just closes the invite.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { answerInvite, battleLimitFor } from '@/lib/server/battles';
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

  let body: { inviteId?: unknown; accept?: unknown; userCardId?: unknown };
  try {
    body = (await readBody(request)) as {
      inviteId?: unknown;
      accept?: unknown;
      userCardId?: unknown;
    };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const inviteId = typeof body.inviteId === 'string' ? body.inviteId : '';
  if (!inviteId) return fail('inviteId is required.', 400);
  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : undefined;

  try {
    const result = await answerInvite(
      userId,
      inviteId,
      body.accept === true,
      userCardId,
      body.accept === true ? await battleLimitFor(userId) : undefined,
    );
    switch (result.kind) {
      case 'not_found':
        return fail('Invite or room not found.', 404);
      case 'not_invitee':
        return fail('That invite is not yours.', 403);
      case 'not_pending':
        return fail('That invite was already answered.', 410);
      case 'not_lobby':
        return fail('That battle already started.', 410);
      case 'full':
        return fail('That lobby is full (15 players).', 409, { code: 'ROOM_FULL' });
      case 'not_owned':
        return fail('Field a copy you own to accept.', 400);
      case 'locked':
        return fail('That copy is on the auction block.', 409, { code: 'COPY_LOCKED' });
      case 'allowance_exhausted':
        return fail(
          `Daily battle allowance used (${result.used}/${result.limit}). Resets at midnight UTC.`,
          429,
          { code: 'ALLOWANCE', used: result.used, limit: result.limit },
        );
      case 'ok':
        return NextResponse.json({ roomId: result.roomId, status: result.status });
    }
  } catch (error) {
    console.error('[battles/room/invite/answer] failed:', error);
    return fail('Could not answer the invite.', 500);
  }
}
