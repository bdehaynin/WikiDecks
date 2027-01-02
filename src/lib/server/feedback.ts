/**
 * lib/server/feedback.ts
 * ---------------------------------------------------------------------------
 * Feedback players send to the site's owner, and the list on `/admin/feedback`.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { afterResponse } from './after-response';
import { moderatorAlert } from './moderator-alert';
import { REPORT_KEEP_MS } from './reports';
import { SharedRateLimiter } from './shared-rate-limit';

export const feedbackLimiter = new SharedRateLimiter('feedback', 10, 60 * 60 * 1000);

const alertOwner = moderatorAlert('feedback-alert', {
  heading: 'New player feedback',
  body: 'A player wrote to you from Send feedback on WikiDecks.',
  cta: 'Read it',
  path: '/admin/feedback',
  tag: 'player-feedback',
});

export async function saveFeedback(
  userId: string,
  feedback: { message: string; page: string | null; device: string | null },
): Promise<void> {
  // The same words again are a second tap on Send, or a retry after a lost answer.
  const sent = await prisma.feedback.findFirst({
    where: { userId, message: feedback.message, closedAt: null },
    select: { id: true },
  });
  if (sent) return;
  await prisma.feedback.create({ data: { userId, ...feedback } });
  await afterResponse('feedback/alert', alertOwner);
}

export async function closeFeedback(id: string): Promise<boolean> {
  const { count } = await prisma.feedback.updateMany({
    where: { id, closedAt: null },
    data: { closedAt: new Date() },
  });
  return count > 0;
}

export async function forgetOldFeedback(now = new Date()): Promise<number> {
  const { count } = await prisma.feedback.deleteMany({
    where: { closedAt: { lt: new Date(now.getTime() - REPORT_KEEP_MS) } },
  });
  return count;
}

const ROW = {
  id: true,
  message: true,
  page: true,
  device: true,
  createdAt: true,
  user: { select: { id: true, username: true, email: true } },
} as const;

/** The newest first: it is about the site as it is now. */
export async function feedbackList() {
  const [waiting, closed] = await Promise.all([
    prisma.feedback.findMany({
      where: { closedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: ROW,
    }),
    prisma.feedback.findMany({
      where: { closedAt: { not: null } },
      orderBy: { closedAt: 'desc' },
      take: 20,
      select: ROW,
    }),
  ]);
  return { waiting, closed };
}

export type FeedbackRow = Awaited<ReturnType<typeof feedbackList>>['waiting'][number];
