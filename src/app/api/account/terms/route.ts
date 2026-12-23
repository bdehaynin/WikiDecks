/**
 * app/api/account/terms/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/account/terms` `{ version }` - record that the signed-in player
 * accepted the current Terms of Sale, including the request for immediate
 * delivery of digital content (see /legal/terms, "Right of withdrawal").
 * Checkout requires the current version (`SALES_TERMS_VERSION`).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { SALES_TERMS_VERSION } from '@/lib/legal';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  let body: { version?: unknown };
  try {
    body = (await readBody(request)) as { version?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (body.version !== SALES_TERMS_VERSION) {
    return NextResponse.json(
      {
        error: 'The Terms of Sale changed. Reload the page and review them again.',
        code: 'TERMS_OUTDATED',
        version: SALES_TERMS_VERSION,
      },
      { status: 409 },
    );
  }

  await prisma.user.update({
    where: { id: userId },
    data: { salesTermsVersion: SALES_TERMS_VERSION, salesTermsAcceptedAt: new Date() },
  });
  return NextResponse.json({ ok: true, version: SALES_TERMS_VERSION });
}
