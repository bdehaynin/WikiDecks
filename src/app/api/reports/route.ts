/**
 * app/api/reports/route.ts
 * ---------------------------------------------------------------------------
 * `POST` reports a player, their messages, a guild message or a guild to the
 * moderators. Body: `{ context, userId | messageId | guildId, reason, note? }`.
 * See `lib/server/reports.ts` for what is kept.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { parseReport } from '@/lib/moderation';
import { readBody } from '@/lib/server/read-body';
import { reportLimiter, reportPlayer } from '@/lib/server/reports';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in to report something.', 401);

  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const parsed = parseReport(body);
  if (!parsed.ok) return fail(parsed.error, 400);

  try {
    if (!(await reportLimiter.attempt(userId)).allowed) {
      return fail('You sent many reports. Try again in half an hour.', 429);
    }
    switch (await reportPlayer(userId, parsed.input)) {
      case 'not_found':
        return fail('This is no longer there to report.', 404);
      case 'self':
        return fail('You cannot report yourself.', 400);
      // Said the same way twice: the first one is still being looked at.
      case 'already':
      case 'ok':
        return NextResponse.json({ ok: true });
    }
  } catch (error) {
    console.error('[reports] failed:', error);
    return fail('Could not send the report. Try again.', 500);
  }
}
