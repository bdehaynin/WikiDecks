/**
 * app/api/collection/tags/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/collection/tags` - replace the tag set on an owned copy.
 *
 * Body: `{ "userCardId": "…", "tags": ["trade-bait"] }`. Whole-set
 * replacement keeps the operation idempotent: retries converge rather than
 * appending duplicates. Tags are validated by `parseTagList` (leading `#`
 * stripped, trimmed, at most 48 chars each, 10 per card, de-duplicated).
 * The copy must belong to the caller.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { MAX_TAGS_PER_CARD, parseTagList, TAG_MAX_LENGTH } from '@/lib/tags';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Read tags on the exact owned copy, including freshly pulled cards. */
export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in to read card tags.', 401);
  const userCardId = new URL(request.url).searchParams.get('userCardId')?.trim();
  if (!userCardId || userCardId.length > 200) return fail('A valid userCardId is required.', 400);
  try {
    const copy = await prisma.userCard.findFirst({
      where: { id: userCardId, userId },
      select: { id: true, tags: true },
    });
    if (!copy) return fail('You no longer have this card.', 404);
    return NextResponse.json({ userCardId: copy.id, tags: copy.tags });
  } catch (error) {
    console.error('[collection/tags] read failed:', error);
    return fail('Could not load the tags.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to tag cards.', 401);
  }

  let body: { userCardId?: unknown; tags?: unknown };
  try {
    body = (await readBody(request)) as { userCardId?: unknown; tags?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);

  const parsed = parseTagList(body.tags);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'NOT_AN_ARRAY':
        return fail('tags must be an array of strings.', 400);
      case 'TAG_TOO_LONG':
        return fail(`Tags must be ${TAG_MAX_LENGTH} characters or fewer.`, 400);
      case 'TOO_MANY_TAGS':
        return fail(`At most ${MAX_TAGS_PER_CARD} tags per card.`, 400);
    }
  }

  try {
    const updated = await prisma.userCard.updateMany({
      where: { id: userCardId, userId },
      data: { tags: parsed.tags },
    });
    if (updated.count === 0) return fail('You no longer have this card.', 404);
    return NextResponse.json({ userCardId, tags: parsed.tags });
  } catch (error) {
    console.error('[collection/tags] failed:', error);
    return fail('Could not save the tags.', 500);
  }
}
