/**
 * app/api/feedback/route.ts
 * ---------------------------------------------------------------------------
 * `POST { message, page?, screen? }` writes to the site's owner. See `lib/feedback.ts`
 * for what goes along.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { deviceLabel, parseFeedback } from '@/lib/feedback';
import { feedbackLimiter, saveFeedback } from '@/lib/server/feedback';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in to send feedback.', 401);

  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const parsed = parseFeedback(body);
  if (!parsed.ok) return fail(parsed.error, 400);

  try {
    if (!(await feedbackLimiter.attempt(userId)).allowed) {
      return fail('That was a lot of feedback, thank you. Try again in an hour.', 429);
    }
    const { message, page, screen } = parsed.input;
    const device = deviceLabel(request.headers.get('user-agent'), screen);
    await saveFeedback(userId, { message, page, device });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[feedback] failed:', error);
    return fail('Could not send it. Try again.', 500);
  }
}
