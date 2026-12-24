/**
 * lib/server/email.ts
 * ---------------------------------------------------------------------------
 * Transactional email through Resend's HTTP API (plain `fetch`, no SDK).
 *
 * Configuration:
 *   RESEND_API_KEY  API key from resend.com (server only).
 *   EMAIL_FROM      Sender, e.g. `WikiDecks <no-reply@wiki-decks.com>`. The
 *                   domain must be verified in Resend.
 *
 * When either is missing:
 * - Production logs an error and reports `sent: false`; callers still answer
 *   the player generically, so nothing leaks.
 * - Any other environment logs the message (including its link) and reports
 *   it as sent, so a Preview or local run can be checked end to end without
 *   sending real mail.
 */

import 'server-only';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Extra headers, such as `List-Unsubscribe` on notification emails. */
  headers?: Record<string, string>;
  /** The same key on a second try: Resend then never delivers the message twice. */
  idempotencyKey?: string;
}

export interface SendResult {
  sent: boolean;
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

function isProduction(): boolean {
  return (
    process.env.VERCEL_ENV === 'production' ||
    (!process.env.VERCEL_ENV && process.env.NODE_ENV === 'production')
  );
}

export async function sendEmail(message: OutgoingEmail): Promise<SendResult> {
  if (!isEmailConfigured()) {
    if (isProduction()) {
      console.error('[email] RESEND_API_KEY or EMAIL_FROM is not set; email not sent');
      return { sent: false };
    }
    // Non-production only: print the message so the flow can be tested.
    // Counts as delivered so the UI behaves as it will with real email.
    console.info(`[email:dev] subject="${message.subject}"\n${message.text}`);
    return { sent: true };
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.headers ? { headers: message.headers } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error(`[email] Resend answered ${response.status}`);
      return { sent: false };
    }
    return { sent: true };
  } catch (error) {
    console.error('[email] send failed:', error instanceof Error ? error.message : 'unknown');
    return { sent: false };
  }
}
