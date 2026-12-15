/**
 * lib/server/account-emails.ts
 * ---------------------------------------------------------------------------
 * The two account emails: "verify your address" and "reset your password".
 * Each issues a fresh single-use token and sends a link to the app origin
 * (see `getAppUrl`; Previews link to their own deployment).
 */

import 'server-only';

import { getAppUrl } from '@/lib/stripe';
import { issueAuthToken, TOKEN_TTL_MS } from '@/lib/server/auth-tokens';
import { sendEmail, type SendResult } from '@/lib/server/email';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function layout(heading: string, body: string, cta: string, link: string, footer: string): string {
  return `<!doctype html><html><body style="margin:0;background:#0f172a;font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#e2e8f0">
<div style="max-width:480px;margin:0 auto;padding:32px 24px">
<p style="font-size:18px;font-weight:700;margin:0 0 24px">WikiDecks</p>
<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(heading)}</h1>
<p style="font-size:14px;line-height:1.6;margin:0 0 24px">${escapeHtml(body)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px">${escapeHtml(cta)}</a></p>
<p style="font-size:12px;line-height:1.6;color:#94a3b8;margin:0 0 8px">Or paste this link into your browser:<br>${escapeHtml(link)}</p>
<p style="font-size:12px;line-height:1.6;color:#94a3b8;margin:0">${escapeHtml(footer)}</p>
</div></body></html>`;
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
  const minutes = Math.round(TOKEN_TTL_MS.RESET_PASSWORD / 60_000);
  const heading = `Reset your password, ${user.username}`;
  const body =
    'Someone asked to reset the password of your WikiDecks account. Choose a new one with the button below.';
  const footer = `This link works once and expires in ${minutes} minutes. If you did not ask for this, ignore this email: your password stays the same.`;
  return sendEmail({
    to: user.email,
    subject: 'Reset your WikiDecks password',
    text: `${heading}\n\n${body}\n\n${link}\n\n${footer}`,
    html: layout(heading, body, 'Choose a new password', link, footer),
  });
}
