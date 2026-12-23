/**
 * app/api/gifts/pro/reveal/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/gifts/pro/reveal` `{ "ids": ["..."] }` - the recipient opened
 * these gifts. Only the caller's own unrevealed gifts change.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { markGiftsRevealed } from '@/lib/server/pro-gifts';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  let body: { ids?: unknown };
  try {
    body = (await readBody(request)) as { ids?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === 'string' && id.length <= 64)
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ error: 'ids must list at least one gift.' }, { status: 400 });
  }
  try {
    return NextResponse.json({ revealed: await markGiftsRevealed(userId, ids) });
  } catch (error) {
    console.error('[gifts/pro/reveal] failed:', error);
    return NextResponse.json({ error: 'Could not open the gift.' }, { status: 500 });
  }
}
