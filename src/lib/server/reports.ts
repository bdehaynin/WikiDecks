/**
 * lib/server/reports.ts
 * ---------------------------------------------------------------------------
 * Reports players make about each other, and what a moderator does with them.
 *
 * The browser only says *what* is reported. The server finds the player behind
 * it, checks that the reporter could really see it, and copies the text itself:
 * a report can neither be invented nor emptied by an edit made afterwards.
 */

import 'server-only';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import type { ReportInput, ReportTarget } from '@/lib/moderation';
import { neutralUsernames } from '@/lib/neutral-username';
import { getAppUrl } from '@/lib/app-url';
import { sameUsername } from '@/lib/username';
import { brandedEmail } from '@/lib/email-document';
import { randomBytes } from 'node:crypto';
import { afterResponse } from './after-response';
import { sendEmail } from './email';
import { moderatorEmails } from './moderators';
import { SharedRateLimiter } from './shared-rate-limit';
import { suspendedWhere } from './suspended-now';
import { sendWebPush } from './web-push';

export interface EvidenceLine {
  label: string;
  text: string;
}

/** Private messages copied into a report: enough to follow, no more than needed. */
const MESSAGES_IN_REPORT = 10;
const NOTES_IN_REPORT = 5;

export const reportLimiter = new SharedRateLimiter('report', 10, 30 * 60 * 1000);
/** One alert an hour at most: ten reports on one evening are one trip to the page. */
const alertLimiter = new SharedRateLimiter('report-alert', 1, 60 * 60 * 1000);

type Found = { reportedId: string; contextId: string | null; evidence: EvidenceLine[] };

const when = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

async function profileEvidence(userId: string, reporterId: string): Promise<EvidenceLine[] | null> {
  const [player, trades] = await Promise.all([
    prisma.user.findFirst({
      where: { id: userId, isBot: false, isHouse: false },
      select: { username: true, bio: true, showcaseGalleryNames: true },
    }),
    // A trade note is the one other text a player can send someone.
    prisma.trade.findMany({
      where: { senderId: userId, receiverId: reporterId, senderNote: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: NOTES_IN_REPORT,
      select: { senderNote: true, createdAt: true },
    }),
  ]);
  if (!player) return null;
  return [
    { label: 'Username', text: player.username },
    ...(player.bio ? [{ label: 'Bio', text: player.bio }] : []),
    ...(player.showcaseGalleryNames.length > 0
      ? [{ label: 'Galleries', text: player.showcaseGalleryNames.filter(Boolean).join(', ') }]
      : []),
    ...trades.map((trade) => ({
      label: `Trade note, ${when(trade.createdAt)}`,
      text: trade.senderNote ?? '',
    })),
  ];
}

async function find(target: ReportTarget, reporterId: string): Promise<Found | null> {
  switch (target.context) {
    case 'profile': {
      const evidence = await profileEvidence(target.userId, reporterId);
      return evidence && { reportedId: target.userId, contextId: null, evidence };
    }
    case 'message': {
      const [profile, messages] = await Promise.all([
        profileEvidence(target.userId, reporterId),
        prisma.directMessage.findMany({
          where: { senderId: target.userId, receiverId: reporterId },
          orderBy: { createdAt: 'desc' },
          take: MESSAGES_IN_REPORT,
          select: { content: true, createdAt: true },
        }),
      ]);
      return (
        profile && {
          reportedId: target.userId,
          contextId: null,
          evidence: [
            ...profile,
            ...messages
              .reverse()
              .map((message) => ({ label: when(message.createdAt), text: message.content })),
          ],
        }
      );
    }
    case 'guild_message': {
      const message = await prisma.guildMessage.findFirst({
        where: {
          id: target.messageId,
          author: { isBot: false, isHouse: false },
          // Only what the reporter can read in their own guild.
          guild: { members: { some: { userId: reporterId } } },
        },
        select: {
          id: true,
          authorId: true,
          content: true,
          createdAt: true,
          author: { select: { username: true } },
          guild: { select: { name: true } },
        },
      });
      return (
        message && {
          reportedId: message.authorId,
          contextId: message.id,
          evidence: [
            { label: 'Username', text: message.author.username },
            { label: 'Guild', text: message.guild.name },
            { label: when(message.createdAt), text: message.content },
          ],
        }
      );
    }
    case 'guild': {
      const guild = await prisma.guild.findFirst({
        where: { id: target.guildId, isHouse: false },
        select: { id: true, leaderId: true, name: true, tag: true, description: true },
      });
      return (
        guild && {
          reportedId: guild.leaderId,
          contextId: guild.id,
          evidence: [
            { label: 'Guild', text: `${guild.name} [${guild.tag}]` },
            ...(guild.description ? [{ label: 'Description', text: guild.description }] : []),
          ],
        }
      );
    }
  }
}

export type ReportResult = 'ok' | 'not_found' | 'self' | 'already';

export async function reportPlayer(reporterId: string, input: ReportInput): Promise<ReportResult> {
  const found = await find(input.target, reporterId);
  if (!found) return 'not_found';
  if (found.reportedId === reporterId) return 'self';
  const { reportedId, contextId, evidence } = found;
  const { context } = input.target;
  const waiting = await prisma.report.findFirst({
    where: { reporterId, reportedId, context, contextId, closedAt: null },
    select: { id: true },
  });
  if (waiting) return 'already';
  await prisma.report.create({
    data: {
      reporterId,
      reportedId,
      context,
      contextId,
      reason: input.reason,
      note: input.note,
      evidence: evidence as unknown as Prisma.InputJsonValue,
    },
  });
  await afterResponse('reports/alert', alertModerators);
  return 'ok';
}

/** Says that something waits, never what: a phone screen and an inbox are not the place for it. */
async function alertModerators(): Promise<void> {
  const emails = moderatorEmails();
  if (emails.length === 0) {
    console.error('[reports] a report waits and MODERATOR_EMAILS names nobody');
    return;
  }
  if (!(await alertLimiter.attempt('all')).allowed) return;
  const moderators = await prisma.user.findMany({
    where: { email: { in: emails }, emailVerifiedAt: { not: null } },
    select: { id: true, email: true },
  });
  const link = `${getAppUrl()}/admin/reports`;
  const heading = 'A player report is waiting';
  const body = 'Someone reported a player or a message on WikiDecks.';
  await Promise.allSettled(
    moderators.flatMap(({ id, email }) => [
      sendWebPush(id, { title: heading, body, url: '/admin/reports', tag: 'player-report' }),
      sendEmail({
        to: email,
        subject: heading,
        text: `${body}\n\n${link}`,
        html: brandedEmail({
          appUrl: getAppUrl(),
          heading,
          body,
          cta: 'See the report',
          link,
          smallPrint:
            "You're getting this because you're a WikiDecks moderator. We send one an hour at most.",
        }),
      }),
    ]),
  );
}

export async function dismissReport(reportId: string): Promise<boolean> {
  const { count } = await prisma.report.updateMany({
    where: { id: reportId, closedAt: null },
    data: { closedAt: new Date(), outcome: 'dismissed' },
  });
  return count > 0;
}

/** Whether "Remove" can do something about this kind of report. */
export const REMOVABLE = ['profile', 'guild_message', 'guild'];

async function freeName(tx: Prisma.TransactionClient): Promise<string> {
  for (const username of neutralUsernames()) {
    const taken = await tx.user.findFirst({
      where: { username: sameUsername(username) },
      select: { id: true },
    });
    if (!taken) return username;
  }
  throw new Error('No free neutral name.');
}

/**
 * Takes away what was reported: the guild message, the name, bio and picture of
 * a profile, or the name and description of a guild. A player given a neutral
 * name picks another one a week later, like after any change of name.
 */
export async function removeReported(
  reportId: string,
  moderatorId: string,
): Promise<'ok' | 'not_found' | 'nothing_to_remove'> {
  return prisma.$transaction(async (tx) => {
    const report = await tx.report.findUnique({
      where: { id: reportId },
      select: { context: true, contextId: true, reportedId: true, reason: true },
    });
    if (!report) return 'not_found';
    const { context, contextId, reportedId, reason } = report;
    if (context === 'guild_message' && contextId) {
      await tx.guildMessage.deleteMany({ where: { id: contextId } });
    } else if (context === 'guild' && contextId) {
      const code = randomBytes(3).toString('hex').toUpperCase();
      await tx.guild.updateMany({
        where: { id: contextId, isHouse: false },
        data: { name: `Guild ${code}`, tag: code.slice(0, 4), description: null, iconUrl: null },
      });
    } else if (context === 'profile') {
      await tx.user.update({
        where: { id: reportedId },
        data: {
          username: await freeName(tx),
          usernameChangedAt: new Date(),
          bio: null,
          avatar: null,
          avatarCardId: null,
          showcaseGalleryNames: [],
        },
      });
    } else {
      return 'nothing_to_remove';
    }
    // Everyone who reported the same thing gets the same answer.
    await tx.report.updateMany({
      where: { reportedId, context, contextId, closedAt: null },
      data: { closedAt: new Date(), outcome: 'removed' },
    });
    // After a suspension closed the report, the text itself is still there to remove.
    await tx.report.updateMany({
      where: { reportedId, context, contextId, outcome: 'suspended' },
      data: { outcome: 'suspended_removed' },
    });
    await tx.moderationAction.create({
      data: { userId: reportedId, moderatorId, action: 'remove', reason },
    });
    return 'ok';
  });
}

/** How long a closed report is kept: a year, so a decision can still be questioned. */
export const REPORT_KEEP_MS = 365 * 24 * 60 * 60 * 1000;

export async function forgetOldReports(now = new Date()): Promise<number> {
  const { count } = await prisma.report.deleteMany({
    where: { closedAt: { lt: new Date(now.getTime() - REPORT_KEEP_MS) } },
  });
  return count;
}

// ---------------------------------------------------------------------------
// The moderator's page
// ---------------------------------------------------------------------------

const PLAYER_SELECT = {
  id: true,
  username: true,
  email: true,
  createdAt: true,
  lastSeenAt: true,
  subscriptionTier: true,
  stripeSubscriptionId: true,
  suspendedAt: true,
  suspendedUntil: true,
  suspensionReason: true,
  moderationActions: {
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { action: true, reason: true, until: true, createdAt: true },
  },
} as const;

export type ModeratedPlayer = Prisma.UserGetPayload<{ select: typeof PLAYER_SELECT }>;

const REPORT_SELECT = {
  id: true,
  context: true,
  reason: true,
  note: true,
  evidence: true,
  createdAt: true,
  closedAt: true,
  outcome: true,
  reporter: { select: { id: true, username: true } },
  reported: { select: PLAYER_SELECT },
} as const;

export type ReportRow = Prisma.ReportGetPayload<{ select: typeof REPORT_SELECT }>;

/** The oldest report first: it has waited the longest. */
export async function reportQueue(): Promise<{ waiting: ReportRow[]; closed: ReportRow[] }> {
  const [waiting, closed] = await Promise.all([
    prisma.report.findMany({
      where: { closedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: REPORT_SELECT,
    }),
    prisma.report.findMany({
      where: { closedAt: { not: null } },
      orderBy: { closedAt: 'desc' },
      take: 20,
      select: REPORT_SELECT,
    }),
  ]);
  return { waiting, closed };
}

export async function suspendedPlayers(now = new Date()): Promise<ModeratedPlayer[]> {
  return prisma.user.findMany({
    where: suspendedWhere(now),
    orderBy: { suspendedAt: 'desc' },
    take: 100,
    select: PLAYER_SELECT,
  });
}

/** Part of a username, or a whole email address. */
export async function searchPlayers(query: string): Promise<ModeratedPlayer[]> {
  const text = query.trim();
  if (text.length < 2) return [];
  return prisma.user.findMany({
    where: {
      isBot: false,
      isHouse: false,
      OR: [
        { username: { contains: text, mode: 'insensitive' } },
        { email: { equals: text.toLowerCase() } },
      ],
    },
    orderBy: { username: 'asc' },
    take: 10,
    select: PLAYER_SELECT,
  });
}

export async function reportsWaiting(): Promise<number> {
  return prisma.report.count({ where: { closedAt: null } });
}
