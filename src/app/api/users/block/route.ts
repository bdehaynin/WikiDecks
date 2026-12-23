/**
 * app/api/users/block/route.ts
 * ---------------------------------------------------------------------------
 * `GET` lists the players the caller has blocked. `POST { userId, blocked }`
 * blocks or unblocks one. See `lib/server/blocks.ts` for what a block does.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { blockedPlayers, blockPlayer, unblockPlayer } from '@/lib/server/blocks';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in.', 401);
  try {
    return NextResponse.json({ players: await blockedPlayers(userId) });
  } catch (error) {
    console.error('[users/block] list failed:', error);
    return fail('Could not load the players you blocked.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in to block a player.', 401);

  let body: { userId?: unknown; blocked?: unknown } | null;
  try {
    body = (await readBody(request)) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const otherId = typeof body?.userId === 'string' ? body.userId.trim() : '';
  if (!otherId || typeof body?.blocked !== 'boolean') {
    return fail('userId and blocked are required.', 400);
  }
  if (otherId === userId) return fail('You cannot block yourself.', 400);

  try {
    if (!body.blocked) await unblockPlayer(userId, otherId);
    else if ((await blockPlayer(userId, otherId)) === 'not_found') {
      return fail('Player not found.', 404);
    }
    return NextResponse.json({ userId: otherId, blocked: body.blocked });
  } catch (error) {
    console.error('[users/block] failed:', error);
    return fail('Could not save that. Try again.', 500);
  }
}
