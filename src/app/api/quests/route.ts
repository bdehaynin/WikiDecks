/** `GET /api/quests` - this week's three quests with the player's progress. */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { weeklyQuestBoard } from '@/lib/server/weekly-quests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'You must be signed in to see quests.' }, { status: 401 });
  try {
    return NextResponse.json(await weeklyQuestBoard(userId));
  } catch (error) {
    console.error('[quests] failed:', error);
    return NextResponse.json({ error: 'Could not load this week’s quests.' }, { status: 500 });
  }
}
