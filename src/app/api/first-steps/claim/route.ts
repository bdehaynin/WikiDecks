/**
 * app/api/first-steps/claim/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/first-steps/claim` `{ step }` - collect a finished step's reward.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { isFirstStepId } from '@/lib/first-steps';
import { claimFirstStep } from '@/lib/server/first-steps';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MESSAGES = {
  NOT_FOUND: 'Account not found.',
  NOT_DONE: 'Finish this step first.',
  ALREADY_CLAIMED: 'This reward is already yours.',
  NOT_NEWCOMER: 'First-step rewards are for new accounts.',
} as const;

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const body = (await readBody(request).catch(() => null)) as { step?: unknown } | null;
  if (!isFirstStepId(body?.step)) {
    return NextResponse.json({ error: 'Unknown step.' }, { status: 400 });
  }
  try {
    const result = await claimFirstStep(userId, body.step);
    if (!result.ok) {
      return NextResponse.json(
        { error: MESSAGES[result.code], code: result.code },
        { status: result.code === 'NOT_FOUND' ? 404 : 409 },
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[first-steps/claim] failed:', error);
    return NextResponse.json({ error: 'Could not claim the reward.' }, { status: 500 });
  }
}
