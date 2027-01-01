/**
 * lib/server/account-emails.ts
 * ---------------------------------------------------------------------------
 * The two account emails: "verify your address" and "reset your password".
 * Each issues a fresh single-use token and sends a link to the app origin
 * (see `getAppUrl`; Previews link to their own deployment).
 */

import 'server-only';

import { getAppUrl } from '@/lib/app-url';
import { issueAuthToken, TOKEN_TTL_MS } from '@/lib/server/auth-tokens';
import { sendEmail, type SendResult } from '@/lib/server/email';
import { brandedEmail, escapeHtml } from '@/lib/email-document';

function layout(heading: string, body: string, cta: string, link: string, footer: string): string {
  return brandedEmail({
    appUrl: new URL(link).origin,
    heading,
    body,
    cta,
    link,
    smallPrint: `Or paste this link into your browser:<br>${escapeHtml(link)}<br><br>${escapeHtml(footer)}`,
  });
}

export async function sendVerificationEmail(
  user: { id: string; email: string; username: string },
  requestUrl?: string,
): Promise<SendResult> {
  const token = await issueAuthToken(user.id, user.email, 'VERIFY_EMAIL');
  const link = `${getAppUrl(requestUrl)}/verify-email?token=${encodeURIComponent(token)}`;
  const hours = Math.round(TOKEN_TTL_MS.VERIFY_EMAIL / 3_600_000);
  const heading = `Confirm your email, ${user.username}`;
  const body =
    'Confirm this address so you can recover your WikiDecks account if you ever lose your password.';
  const footer = `This link works once and expires in ${hours} hours. If you did not create a WikiDecks account, you can ignore this email.`;
  return sendEmail({
    to: user.email,
    subject: 'Confirm your WikiDecks email',
    text: `${heading}\n\n${body}\n\n${link}\n\n${footer}`,
    html: layout(heading, body, 'Confirm my email', link, footer),
  });
}

export async function sendPasswordResetEmail(
  user: { id: string; email: string; username: string },
  requestUrl?: string,
): Promise<SendResult> {
  const token = await issueAuthToken(user.id, user.email, 'RESET_PASSWORD');
  const link = `${getAppUrl(requestUrl)}/reset-password?token=${encodeURIComponent(token)}`;
  const hours = Math.round(TOKEN_TTL_MS.RESET_PASSWORD / 3_600_000);
  const heading = `Reset your password, ${user.username}`;
  const body =
    'Someone asked to reset the password for your WikiDecks account. If it was you, choose a new one below.';
  const footer = `This link works once and expires in ${hours === 1 ? 'an hour' : `${hours} hours`}. If it wasn't you, ignore this email and your password stays the same.`;
  return sendEmail({
    to: user.email,
    subject: 'Reset your WikiDecks password',
    text: `${heading}\n\n${body}\n\n${link}\n\n${footer}`,
    html: layout(heading, body, 'Choose a new password', link, footer),
  });
}
