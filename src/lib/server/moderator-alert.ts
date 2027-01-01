/**
 * lib/server/moderator-alert.ts
 * ---------------------------------------------------------------------------
 * Tells the owner that something waits on their pages, by push and email. It
 * says that something waits, never what: a phone screen and an inbox are not
 * the place for it.
 */

import 'server-only';

import { getAppUrl } from '@/lib/app-url';
import { brandedEmail } from '@/lib/email-document';
import { prisma } from '@/lib/prisma';
import { sendEmail } from './email';
import { moderatorEmails } from './moderators';
import { SharedRateLimiter } from './shared-rate-limit';
import { sendWebPush } from './web-push';

export interface ModeratorAlert {
  heading: string;
  body: string;
  /** The button of the email. */
  cta: string;
  /** The owner's page that lists what waits. */
  path: string;
  tag: string;
}

/** One alert an hour at most: ten on one evening are one trip to the page. */
export function moderatorAlert(name: string, alert: ModeratorAlert): () => Promise<void> {
  const limiter = new SharedRateLimiter(name, 1, 60 * 60 * 1000);
  const { heading, body, cta, path, tag } = alert;
  return async () => {
    const emails = moderatorEmails();
    if (emails.length === 0) {
      console.error(`[${name}] something waits and MODERATOR_EMAILS names nobody`);
      return;
    }
    if (!(await limiter.attempt('all')).allowed) return;
    const moderators = await prisma.user.findMany({
      where: { email: { in: emails }, emailVerifiedAt: { not: null } },
      select: { id: true, email: true },
    });
    const link = `${getAppUrl()}${path}`;
    await Promise.allSettled(
      moderators.flatMap(({ id, email }) => [
        sendWebPush(id, { title: heading, body, url: path, tag }),
        sendEmail({
          to: email,
          subject: heading,
          text: `${body}\n\n${link}`,
          html: brandedEmail({
            appUrl: getAppUrl(),
            heading,
            body,
            cta,
            link,
            smallPrint:
              "You're getting this because you're a WikiDecks moderator. We send one an hour at most.",
          }),
        }),
      ]),
    );
  };
}
