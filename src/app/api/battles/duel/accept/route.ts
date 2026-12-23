/**
 * app/api/battles/duel/accept/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/battles/duel/accept` - accept a challenge with your own 3-card
 * deck. HP is summed DEF on both sides; the accepter strikes first.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { acceptChallenge, battleLimitFor } from '@/lib/server/battles';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to accept a duel.', 401);
  }

  let body: { duelId?: unknown; deckIds?: unknown };
  try {
    body = (await readBody(request)) as { duelId?: unknown; deckIds?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const duelId = typeof body.duelId === 'string' ? body.duelId : '';
  if (!duelId) return fail('duelId is required.', 400);

  try {
    const result = await acceptChallenge(
      userId,
      duelId,
      body.deckIds,
      await battleLimitFor(userId),
    );
    switch (result.kind) {
      case 'not_found':
        return fail('Duel not found.', 404);
      case 'not_opponent':
        return fail('Only the challenged player can accept.', 403);
      case 'not_challenged':
        return fail('That challenge is no longer open.', 410);
      case 'bad_deck':
        return fail('Field exactly 3 distinct cards.', 400);
      case 'not_owned':
        return fail('You can only field cards you own.', 403);
      case 'locked':
        return fail('A fielded copy moved or locked. Re-pick your deck.', 409, {
          code: 'COPY_LOCKED',
        });
      case 'allowance_exhausted':
        return fail(
          `Daily battle allowance used (${result.used}/${result.limit}). Resets at midnight UTC.`,
          429,
          { code: 'ALLOWANCE', used: result.used, limit: result.limit },
        );
      case 'ok':
        return NextResponse.json(
          {
            duelId: result.duelId,
            challengerHp: result.challengerHp,
            opponentHp: result.opponentHp,
            turnUserId: result.turnUserId,
          },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[battles/duel/accept] failed:', error);
    return fail('Could not accept the challenge.', 500);
  }
}
