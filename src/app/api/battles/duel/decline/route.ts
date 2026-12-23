/**
 * app/api/battles/duel/decline/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/duel/decline` - the challenged player passes.
 * Body: `{ "duelId": "…" }`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { declineChallenge } from '@/lib/server/battles';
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
    const result = await declineChallenge(userId, duelId);
    switch (result.kind) {
      case 'not_found':
        return fail('Duel not found.', 404);
      case 'not_opponent':
        return fail('Only the challenged player can decline.', 403);
      case 'not_challenged':
        return fail('That challenge is no longer open.', 410);
      case 'ok':
        return NextResponse.json({ duelId: result.duelId, status: 'DECLINED' });
    }
  } catch (error) {
    console.error('[battles/duel/decline] failed:', error);
    return fail('Could not decline the challenge.', 500);
  }
}
