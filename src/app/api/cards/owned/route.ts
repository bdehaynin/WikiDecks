/**
 * app/api/cards/owned/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/cards/owned` - which of these articles the signed-in player
 * owns at least one copy of. The catalogue grid asks once per page it loads,
 * so the public catalogue responses stay cacheable and user-free.
 *
 * Body: `{ "wikiTitles": ["…"] }`, at most one catalogue page.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_TITLES = 100;

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });

  let body: { wikiTitles?: unknown };
  try {
    body = (await readBody(request)) as { wikiTitles?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const titles = Array.isArray(body.wikiTitles)
    ? [
        ...new Set(
          body.wikiTitles
            .filter((title): title is string => typeof title === 'string')
            .map((title) => title.trim())
            .filter((title) => title.length > 0 && title.length <= 512),
        ),
      ]
    : [];
  if (titles.length === 0 || titles.length > MAX_TITLES) {
    return NextResponse.json(
      { error: `wikiTitles must contain between 1 and ${MAX_TITLES} titles.` },
      { status: 400 },
    );
  }

  try {
    const rows = await prisma.userCard.findMany({
      where: { userId, card: { wikiTitle: { in: titles } } },
      select: { card: { select: { wikiTitle: true } } },
      distinct: ['cardId'],
    });
    return NextResponse.json(
      { owned: rows.map((row) => row.card.wikiTitle) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('[cards/owned] failed:', error);
    return NextResponse.json({ error: 'Could not load owned cards.' }, { status: 500 });
  }
}
