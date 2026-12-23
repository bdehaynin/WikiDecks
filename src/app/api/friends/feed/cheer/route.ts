/**
 * `POST /api/friends/feed/cheer` - give a friend's moment a "Bravo".
 *
 * Body: `{ "eventKey": "pull:…" | "win:…" | "achievement:…" }`. The moment
 * must be a friend's, from this week. Cheering twice changes nothing.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { cheerFeedEvent, FeedCheerError } from '@/lib/server/friends-feed';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'You must be signed in to cheer.' }, { status: 401 });
  let eventKey: unknown;
  try {
    eventKey = ((await readBody(request)) as { eventKey?: unknown }).eventKey;
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  try {
    return NextResponse.json(await cheerFeedEvent(userId, eventKey));
  } catch (error) {
    if (error instanceof FeedCheerError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[friends/feed/cheer] failed:', error);
    return NextResponse.json({ error: 'Could not send that cheer.' }, { status: 500 });
  }
}
