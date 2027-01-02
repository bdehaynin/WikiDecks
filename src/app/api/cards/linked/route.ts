/**
 * `GET /api/cards/linked?id=…` - catalogue cards whose Wikipedia articles are
 * closely tied to this card's article, and which the viewer owns.
 * Works signed out too; ownership is then simply empty.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { linkedCards } from '@/lib/server/linked-cards';
import { withDeadline } from '@/lib/with-deadline';

import { clientIpFromHeaders } from '@/lib/rate-limit';
import { articleReadLimiter } from '@/lib/server/shared-rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A Wikipedia that does not answer must not hold the request, which is paid for, open. */
const MAX_WAIT_MS = 10_000;

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id')?.trim() ?? '';
  if (!id || id.length > 200)
    return NextResponse.json({ error: 'id is required.' }, { status: 400 });
  if (!articleReadLimiter.attempt(clientIpFromHeaders(request.headers)).allowed)
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  try {
    const result = await withDeadline(
      linkedCards(id, await getCurrentUserId()),
      MAX_WAIT_MS,
      undefined,
    );
    if (result === undefined)
      return NextResponse.json({ error: 'Could not load linked cards.' }, { status: 503 });
    if (!result) return NextResponse.json({ error: 'No such card.' }, { status: 404 });
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'private, max-age=300' },
    });
  } catch (error) {
    console.error('[cards/linked] failed:', error);
    return NextResponse.json({ error: 'Could not load linked cards.' }, { status: 502 });
  }
}
