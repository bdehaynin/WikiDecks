/** `GET /api/friends/feed` - this week's moments of the player and their friends. */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { friendsFeed } from '@/lib/server/friends-feed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'You must be signed in to see the feed.' }, { status: 401 });
  try {
    return NextResponse.json({ items: await friendsFeed(userId) });
  } catch (error) {
    console.error('[friends/feed] failed:', error);
    return NextResponse.json({ error: 'Could not load the friends feed.' }, { status: 500 });
  }
}
