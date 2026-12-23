/**
 * app/api/battles/duel/cancel/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/duel/cancel` - the challenger withdraws an open
 * challenge. Body: `{ "duelId": "…" }`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { cancelChallenge } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in.', 401);

  let body: { duelId?: unknown };
  try {
    body = (await readBody(request)) as { duelId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const duelId = typeof body.duelId === 'string' ? body.duelId : '';
  if (!duelId) return fail('duelId is required.', 400);

  try {
    const result = await cancelChallenge(userId, duelId);
    switch (result.kind) {
      case 'not_found':
        return fail('Duel not found.', 404);
      case 'forbidden':
        return fail('Only the challenger can cancel.', 403);
      case 'not_challenged':
        return fail('That challenge is no longer open.', 410);
      case 'ok':
        return NextResponse.json({ duelId: result.duelId, status: 'CANCELLED' });
    }
  } catch (error) {
    console.error('[battles/duel/cancel] failed:', error);
    return fail('Could not cancel the challenge.', 500);
  }
}
