/**
 * `POST /api/quests/claim` - collect a finished weekly quest.
 *
 * Body: `{ "questId": "<quest id>" | "bonus" }`. Each reward pays once per week.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimWeeklyQuest, WeeklyQuestError } from '@/lib/server/weekly-quests';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'You must be signed in to claim a quest.' }, { status: 401 });
  let questId: unknown;
  try {
    questId = ((await readBody(request)) as { questId?: unknown }).questId;
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  try {
    return NextResponse.json(await claimWeeklyQuest(userId, questId));
  } catch (error) {
    if (error instanceof WeeklyQuestError)
      return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[quests/claim] failed:', error);
    return NextResponse.json({ error: 'Could not claim that quest.' }, { status: 500 });
  }
}
