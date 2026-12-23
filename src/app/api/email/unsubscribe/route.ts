/**
 * app/api/email/unsubscribe/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/email/unsubscribe?t=<token>&k=<kind|ALL>` - turn off one kind of
 * notification email (or all of them) without signing in. Mail apps call it
 * for one-click unsubscribe (RFC 8058, `List-Unsubscribe-Post`); the
 * `/unsubscribe` page calls it from its button. The token comes from the
 * email (see `lib/server/email-notices.ts`) and only works for its player.
 *
 * `GET` changes nothing (link scanners prefetch links): it sends the
 * visitor to the `/unsubscribe` page.
 */

import { NextResponse } from 'next/server';

import {
  EMAIL_PREFERENCE_KEYS,
  EMAIL_PREFERENCE_LIST,
  isEmailNoticeKind,
  type EmailPreferenceKey,
} from '@/lib/email-preferences';
import { prisma } from '@/lib/prisma';
import { verifyUnsubscribeToken } from '@/lib/server/email-notices';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

async function readInput(request: Request): Promise<{ token: unknown; kind: unknown }> {
  const url = new URL(request.url);
  let token: unknown = url.searchParams.get('t');
  let kind: unknown = url.searchParams.get('k');
  if (request.headers.get('content-type')?.includes('application/json')) {
    try {
      const body = (await readBody(request)) as { t?: unknown; k?: unknown };
      token = body.t ?? token;
      kind = body.k ?? kind;
    } catch {
      /* One-click bodies are form-encoded; the query string carries the rest. */
    }
  }
  return { token, kind };
}

export async function POST(request: Request) {
  const { token, kind } = await readInput(request);
  const userId = verifyUnsubscribeToken(token);
  if (!userId) return reply({ error: 'This unsubscribe link is not valid.' }, 400);
  let keys: EmailPreferenceKey[];
  if (kind === 'ALL') keys = EMAIL_PREFERENCE_LIST;
  else if (isEmailNoticeKind(kind)) keys = [EMAIL_PREFERENCE_KEYS[kind]];
  else return reply({ error: 'Unknown email type.' }, 400);
  try {
    const data = Object.fromEntries(keys.map((key) => [key, false]));
    const result = await prisma.user.updateMany({ where: { id: userId }, data });
    if (result.count === 0) return reply({ error: 'This account no longer exists.' }, 404);
    return reply({ ok: true, unsubscribed: keys });
  } catch (error) {
    console.error('[email/unsubscribe] failed:', error);
    return reply({ error: 'Could not update your email settings. Try again.' }, 500);
  }
}

export function GET(request: Request) {
  const url = new URL(request.url);
  const target = new URL('/unsubscribe', url.origin);
  for (const key of ['t', 'k']) {
    const value = url.searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  return NextResponse.redirect(target, 303);
}
