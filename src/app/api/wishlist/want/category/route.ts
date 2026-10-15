import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });

  let body: { category?: unknown };
  try {
    body = (await request.json()) as { category?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const category = typeof body.category === 'string' ? body.category.trim() : '';
  if (!category || category.length > 120) {
    return NextResponse.json(
      { error: 'A valid collection category is required.' },
      { status: 400 },
    );
  }

  try {
    const total = await prisma.card.count({ where: { primaryCategory: category } });
    if (total === 0) return NextResponse.json({ error: 'Collection not found.' }, { status: 404 });

    // Insert the whole missing set in Postgres. No unbounded card-ID list is
    // read into the function, and ON CONFLICT makes retries idempotent.
    const added = await prisma.$executeRaw`
      INSERT INTO profile_wishlist (id, "userId", "cardId", "createdAt", notify)
      SELECT gen_random_uuid()::text, ${userId}, c.id, NOW(), TRUE
      FROM cards c
      WHERE c."primaryCategory" = ${category}
        AND NOT EXISTS (
          SELECT 1 FROM user_cards uc
          WHERE uc."cardId" = c.id AND uc."userId" = ${userId}
        )
      ON CONFLICT ("userId", "cardId") DO NOTHING
    `;
    return NextResponse.json({ added }, { status: 201 });
  } catch (error) {
    console.error('[wishlist/want/category] failed:', error);
    return NextResponse.json({ error: 'Could not update your wishlist.' }, { status: 500 });
  }
}
