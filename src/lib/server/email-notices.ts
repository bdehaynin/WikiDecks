/**
 * lib/server/email-notices.ts
 * ---------------------------------------------------------------------------
 * Notification emails: "you were outbid", "your card sold" and the two
 * reminders sent by `lib/server/reminders.ts`.
 *
 * Rules every email follows:
 * - Only to a human player whose switch for that kind is on (see
 *   `lib/email-preferences.ts`). Bots and house accounts never get mail, and
 *   neither does a reserved `.invalid` address.
 * - Each one is recorded in `email_notices` under a unique (player, kind,
 *   subject) key before it goes out, so a retried request or cron tick never
 *   sends it twice. A failed send releases the key so a later tick can retry.
 * - Each one carries a one-click unsubscribe link (RFC 8058 headers plus a
 *   footer link to `/unsubscribe`) that works without signing in.
 * - Auction emails are capped per player per day, and the outbid email waits
 *   until the player is away (the bell and push cover them while online).
 * - All of them together stay under a daily ceiling, so account emails always
 *   have room.
 */

import 'server-only';

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import {
  EMAIL_PREFERENCE_KEYS,
  EMAIL_PREFERENCE_LABELS,
  type EmailNoticeKind,
} from '@/lib/email-preferences';
import { formatWikicoins } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import { getAppUrl } from '@/lib/stripe';
import { sendEmail } from '@/lib/server/email';
import { auctionSearchPath, soldNoticeParts, type SaleNoticeParties } from '@/lib/sale-notice';
import { emailDocument } from '@/lib/email-document';

/** A player counts as away this long after their last heartbeat. */
export const AWAY_AFTER_MS = 10 * 60 * 1000;

/** At most this many auction emails per player per rolling day. */
export const AUCTION_EMAILS_PER_DAY = 6;

/**
 * At most this many notification emails to all players together per rolling
 * day. The mail provider's free plan sends 100 a day: without a ceiling, a busy
 * evening of auctions would stop sign-up and password emails. Raise it with
 * `EMAIL_NOTICES_PER_DAY` on a bigger plan.
 */
export const NOTICE_EMAILS_PER_DAY = 60;

/**
 * The part of that ceiling the daily reminders may use. They go out all at
 * once, and would otherwise leave nothing for the auctions of the next 24
 * hours, whose emails are about a player's own coins and cards.
 */
const REMINDER_SHARE = 2 / 3;

/** Wait before the second and last try of an auction email. */
const RETRY_AFTER_MS = 1500;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NoticeContent {
  subject: string;
  heading: string;
  body: string;
  cta: string;
  /** App path the button opens, e.g. `/auctions`. */
  path: string;
}

export interface NoticeRecipient {
  id: string;
  email: string;
  username: string;
  isBot: boolean;
  isHouse: boolean;
  lastSeenAt: Date | null;
  emailOutbid: boolean;
  emailSold: boolean;
  emailStreak: boolean;
  emailFreePack: boolean;
}

export const NOTICE_RECIPIENT_SELECT = {
  id: true,
  email: true,
  username: true,
  isBot: true,
  isHouse: true,
  lastSeenAt: true,
  emailOutbid: true,
  emailSold: true,
  emailStreak: true,
  emailFreePack: true,
} as const;

export function outbidEmail(lot: { cardTitle: string | null; amount: number }): NoticeContent {
  const { card } = soldNoticeParts({ buyerName: null, cardTitle: lot.cardTitle });
  const name = lot.cardTitle?.trim() ? card : 'a card you wanted';
  return {
    subject: `You were outbid on ${name}`,
    heading: 'Someone outbid you',
    body: `The bid on ${name} is now ${formatWikicoins(lot.amount)}. Your WikiCoins are back in your balance, so you can bid again before the auction ends.`,
    cta: 'Bid again',
    path: auctionSearchPath(lot.cardTitle),
  };
}

export interface SoldNotice extends SaleNoticeParties {
  price: number;
}

export function soldEmail(notice: SoldNotice): NoticeContent {
  const { buyer, card } = soldNoticeParts(notice);
  return {
    subject: `${buyer} bought your card on WikiDecks`,
    heading: 'Your auction sold',
    body: `${buyer} won your auction for ${card}. ${formatWikicoins(notice.price)} ${notice.price === 1 ? 'was' : 'were'} added to your balance.`,
    cta: 'See your sales',
    path: '/auctions?tab=sales',
  };
}

// ---------------------------------------------------------------------------
// Unsubscribe tokens
// ---------------------------------------------------------------------------

function unsubscribeSecret(): string | null {
  const secret = process.env.NEXTAUTH_SECRET;
  return secret && secret.length > 0 ? secret : null;
}

function sign(userId: string, secret: string): string {
  return createHmac('sha256', secret).update(`email-unsubscribe:${userId}`).digest('base64url');
}

/** A token that lets its holder change this player's email switches. */
export function unsubscribeToken(userId: string): string | null {
  const secret = unsubscribeSecret();
  return secret ? `${userId}.${sign(userId, secret)}` : null;
}

/** The player id a token was issued for, or null when it does not verify. */
export function verifyUnsubscribeToken(token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 200) return null;
  const secret = unsubscribeSecret();
  if (!secret) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const userId = token.slice(0, dot);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) return null;
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(userId, secret));
  return given.length === expected.length && timingSafeEqual(given, expected) ? userId : null;
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

/** True for an address mail can actually reach (bots use `.invalid`). */
export function isDeliverableAddress(email: string): boolean {
  return (
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !/\.(invalid|test|example|localhost)$/i.test(email)
  );
}

/** Whether this player wants (and can receive) emails of this kind. */
export function wantsEmail(user: NoticeRecipient, kind: EmailNoticeKind): boolean {
  return (
    !user.isBot &&
    !user.isHouse &&
    user[EMAIL_PREFERENCE_KEYS[kind]] === true &&
    isDeliverableAddress(user.email)
  );
}

/** Record a notice; false when it was already recorded (sent before). */
export async function claimNotice(
  userId: string,
  kind: EmailNoticeKind,
  refId: string,
): Promise<boolean> {
  try {
    await prisma.emailNotice.create({ data: { userId, kind, refId } });
    return true;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      return false;
    }
    throw error;
  }
}

/** Forget a notice whose delivery failed, so a later attempt may retry it. */
export async function releaseNotice(
  userId: string,
  kind: EmailNoticeKind,
  refId: string,
): Promise<void> {
  await prisma.emailNotice.deleteMany({ where: { userId, kind, refId } });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Builds the email; exported for tests. */
export function renderNoticeEmail(
  user: Pick<NoticeRecipient, 'id' | 'username'>,
  kind: EmailNoticeKind,
  content: NoticeContent,
  appUrl: string,
) {
  const token = unsubscribeToken(user.id);
  const query = token ? `t=${encodeURIComponent(token)}&k=${kind}` : '';
  const unsubscribePage = token ? `${appUrl}/unsubscribe?${query}` : `${appUrl}/settings`;
  const oneClick = token ? `${appUrl}/api/email/unsubscribe?${query}` : null;
  const link = `${appUrl}${content.path}`;
  const settings = `${appUrl}/settings`;
  const label = EMAIL_PREFERENCE_LABELS[EMAIL_PREFERENCE_KEYS[kind]].label;
  const why = `You get this email because "${label}" emails are on for your WikiDecks account (${user.username}).`;

  const text = [
    content.heading,
    '',
    content.body,
    '',
    `${content.cta}: ${link}`,
    '',
    '--',
    why,
    `Unsubscribe: ${unsubscribePage}`,
    `All email settings: ${settings}`,
  ].join('\n');

  const html = emailDocument(
    480,
    `<p style="font-size:18px;font-weight:700;margin:0 0 24px">WikiDecks</p>
<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(content.heading)}</h1>
<p style="font-size:14px;line-height:1.6;margin:0 0 24px">${escapeHtml(content.body)}</p>
<p style="margin:0 0 32px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px">${escapeHtml(content.cta)}</a></p>
<p style="font-size:12px;line-height:1.6;color:#94a3b8;margin:0">${escapeHtml(why)}<br><a href="${escapeHtml(unsubscribePage)}" style="color:#94a3b8">Unsubscribe</a> · <a href="${escapeHtml(settings)}" style="color:#94a3b8">Email settings</a></p>`,
  );

  const headers: Record<string, string> = oneClick
    ? {
        'List-Unsubscribe': `<${oneClick}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      }
    : {};
  return { subject: content.subject, text, html, headers };
}

/** Whether today's notification emails leave room for one more of this kind. */
async function withinDailyLimit(kind: EmailNoticeKind, now: Date): Promise<boolean> {
  const configured = Number(process.env.EMAIL_NOTICES_PER_DAY);
  const limit = configured > 0 ? configured : NOTICE_EMAILS_PER_DAY;
  const createdAt = { gt: new Date(now.getTime() - DAY_MS) };
  // A reminder may have gone out as a push only, also one past the reminders' own share.
  const reminders = [
    { kind: 'STREAK' as const, user: { emailStreak: true } },
    { kind: 'FREE_PACK' as const, user: { emailFreePack: true } },
  ];
  // The notice being sent is already recorded, so it counts itself.
  const [news, reminded] = await Promise.all([
    prisma.emailNotice.count({ where: { createdAt, kind: { in: ['OUTBID', 'SOLD'] } } }),
    prisma.emailNotice.count({ where: { createdAt, OR: reminders } }),
  ]);
  const share = Math.floor(limit * REMINDER_SHARE);
  const isReminder = kind === 'STREAK' || kind === 'FREE_PACK';
  return news + Math.min(reminded, share) <= limit && (!isReminder || reminded <= share);
}

/**
 * Send one notice email. Does not record it: see `claimNotice`. With `retry`,
 * a send the mail service refused or did not answer is tried once more.
 */
export async function sendNoticeEmail(
  user: NoticeRecipient,
  kind: EmailNoticeKind,
  content: NoticeContent,
  { retry = false }: { retry?: boolean } = {},
): Promise<boolean> {
  if (!wantsEmail(user, kind)) return false;
  if (!(await withinDailyLimit(kind, new Date()))) {
    console.warn(`[email-notices] ${kind} email skipped: daily limit reached`);
    return false;
  }
  const email = {
    to: user.email,
    ...renderNoticeEmail(user, kind, content, getAppUrl()),
    // An answer that came too late looks like a refusal.
    ...(retry ? { idempotencyKey: randomUUID() } : {}),
  };
  if ((await sendEmail(email)).sent) return true;
  if (!retry) return false;
  await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
  return (await sendEmail(email)).sent;
}

/**
 * The outbid and sold emails, called after the auction change committed.
 * Never throws: an email problem must not undo or fail a bid or a sale.
 */
export async function emailAuctionNotice(
  userId: string,
  kind: 'OUTBID' | 'SOLD',
  auctionId: string,
  content: NoticeContent,
  now: Date = new Date(),
): Promise<void> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: NOTICE_RECIPIENT_SELECT,
    });
    if (!user || !wantsEmail(user, kind)) return;
    if (
      kind === 'OUTBID' &&
      user.lastSeenAt &&
      now.getTime() - user.lastSeenAt.getTime() < AWAY_AFTER_MS
    ) {
      return;
    }
    const recent = await prisma.emailNotice.count({
      where: {
        userId,
        kind: { in: ['OUTBID', 'SOLD'] },
        createdAt: { gt: new Date(now.getTime() - DAY_MS) },
      },
    });
    if (recent >= AUCTION_EMAILS_PER_DAY) return;
    if (!(await claimNotice(userId, kind, auctionId))) return;
    // Nothing sends an auction email again later, unlike the daily reminders.
    if (!(await sendNoticeEmail(user, kind, content, { retry: true }))) {
      await releaseNotice(userId, kind, auctionId);
    }
  } catch (error) {
    console.error(
      `[email-notices] ${kind} email failed:`,
      error instanceof Error ? error.message : 'unknown',
    );
  }
}
