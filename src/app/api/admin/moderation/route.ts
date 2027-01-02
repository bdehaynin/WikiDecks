/**
 * app/api/admin/moderation/route.ts
 * ---------------------------------------------------------------------------
 * `POST` what a moderator decides on `/admin/reports` and `/admin/feedback`:
 *
 * - `{ action: 'suspend', userId, length: 'day' | 'week' | 'lifted', reason }`
 * - `{ action: 'lift', userId }`
 * - `{ action: 'remove' | 'dismiss', reportId }`
 * - `{ action: 'close_feedback', feedbackId }`
 *
 * Everyone who is not a moderator gets the 404 of a page that does not exist.
 */

import { NextResponse } from 'next/server';

import { isReportReason, SUSPENSION_LENGTHS, type SuspensionLength } from '@/lib/moderation';
import { closeFeedback } from '@/lib/server/feedback';
import { currentModerator } from '@/lib/server/moderators';
import { readBody } from '@/lib/server/read-body';
import { dismissReport, removeReported } from '@/lib/server/reports';
import { liftSuspension, suspendPlayer } from '@/lib/server/suspensions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** A long list of listings and battles is settled one by one. */
export const maxDuration = 60;

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

const done = () => NextResponse.json({ ok: true });

export async function POST(request: Request) {
  const moderator = await currentModerator();
  if (!moderator) return fail('Not found.', 404);

  let body: Record<string, unknown>;
  try {
    body = ((await readBody(request)) ?? {}) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const userId = typeof body.userId === 'string' ? body.userId : '';
  const reportId = typeof body.reportId === 'string' ? body.reportId : '';

  try {
    switch (body.action) {
      case 'suspend': {
        const { reason } = body;
        const length = SUSPENSION_LENGTHS.find((choice) => choice.id === body.length)?.id;
        if (!userId || !length || !isReportReason(reason)) {
          return fail('Choose a reason and how long.', 400);
        }
        const result = await suspendPlayer({
          userId,
          moderatorId: moderator.id,
          reason,
          length: length satisfies SuspensionLength,
        });
        if (result === 'not_found') return fail('Player not found.', 404);
        if (result === 'protected') return fail('This account cannot be suspended.', 409);
        return done();
      }
      case 'lift':
        return (await liftSuspension(userId, moderator.id)) === 'ok'
          ? done()
          : fail('This account is not suspended any more.', 409);
      case 'remove': {
        const result = await removeReported(reportId, moderator.id);
        if (result === 'not_found') return fail('Report not found.', 404);
        if (result === 'nothing_to_remove') return fail('There is nothing to remove here.', 409);
        return done();
      }
      case 'dismiss':
        return (await dismissReport(reportId)) ? done() : fail('This report is closed.', 409);
      case 'close_feedback': {
        const feedbackId = typeof body.feedbackId === 'string' ? body.feedbackId : '';
        return (await closeFeedback(feedbackId)) ? done() : fail('This one is done already.', 409);
      }
      default:
        return fail('Unknown action.', 400);
    }
  } catch (error) {
    console.error('[admin/moderation] failed:', error);
    return fail('Could not save that. Try again.', 500);
  }
}
