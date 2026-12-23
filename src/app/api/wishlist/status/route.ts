import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { readBody } from '@/lib/server/read-body';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** One membership lookup keeps the inspector in sync across devices without loading the whole wishlist. */
export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to view your wishlist.' }, { status: 401 });
  const cardId = new URL(request.url).searchParams.get('cardId')?.trim();
  if (!cardId) return NextResponse.json({ error: 'cardId is required.' }, { status: 400 });
  try {
    const card = await prisma.card.findUnique({
      where: { id: cardId },
      select: { wikiTitle: true },
    });
    const row = card
      ? await prisma.profileWishlist.findUnique({
          where: { userId_wikiTitle: { userId, wikiTitle: card.wikiTitle } },
          select: { cardId: true, notify: true },
        })
      : null;
    return NextResponse.json(
      { cardId, wished: row !== null, notify: row?.notify ?? true },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Could not load wishlist status.' }, { status: 500 });
  }
}

/** Notification preferences belong to the signed-in owner, not this device. */
export async function PATCH(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to change notifications.' }, { status: 401 });
  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }
  if (
    typeof body !== 'object' ||
    body === null ||
    !('cardId' in body) ||
    typeof body.cardId !== 'string' ||
    !body.cardId.trim() ||
    !('notify' in body) ||
    typeof body.notify !== 'boolean'
  ) {
    return NextResponse.json(
      { error: 'cardId and a boolean notify preference are required.' },
      { status: 400 },
    );
  }
  const cardId = body.cardId.trim();
  try {
    const card = await prisma.card.findUnique({
      where: { id: cardId },
      select: { wikiTitle: true },
    });
    const updated = await prisma.profileWishlist.updateMany({
      where: {
        userId,
        OR: [{ cardId }, ...(card ? [{ wikiTitle: card.wikiTitle }] : [])],
      },
      data: { notify: body.notify },
    });
    if (updated.count === 0)
      return NextResponse.json({ error: 'That card is not in your wishlist.' }, { status: 404 });
    return NextResponse.json(
      { cardId, notify: body.notify },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json({ error: 'Could not save notification preference.' }, { status: 500 });
  }
}
