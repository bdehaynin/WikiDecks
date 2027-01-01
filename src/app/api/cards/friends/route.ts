import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { withRelated } from '@/lib/server/with-related';
import { collectionLocks } from '@/lib/server/collection-tools';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to find friends with this card.' }, { status: 401 });
  const cardId = new URL(request.url).searchParams.get('cardId');
  if (!cardId || cardId.length > 200)
    return NextResponse.json({ error: 'cardId is required.' }, { status: 400 });
  try {
    const friendships = await prisma.friendship.findMany({
      where: { status: 'ACCEPTED', OR: [{ requesterId: userId }, { addresseeId: userId }] },
      select: { requesterId: true, addresseeId: true },
    });
    const ids = friendships.map((f) => (f.requesterId === userId ? f.addresseeId : f.requesterId));
    const copies = await prisma.userCard.findMany({
      where: { userId: { in: ids }, cardId, inAuction: false, isFavorite: false },
      select: { id: true, userId: true, user: { select: { username: true } } },
    });
    const locked = new Set(
      (
        await collectionLocks(
          prisma,
          copies.map((c) => c.id),
        )
      ).map((c) => c.userCardId),
    );
    const unique = new Map<string, { userId: string; username: string; userCardId: string }>();
    for (const copy of withRelated(copies, 'user'))
      if (!locked.has(copy.id))
        unique.set(copy.userId, {
          userId: copy.userId,
          username: copy.user.username,
          userCardId: copy.id,
        });
    return NextResponse.json({ friends: [...unique.values()] });
  } catch (error) {
    console.error('[cards/friends]', error);
    return NextResponse.json({ error: 'Could not find friends with this card.' }, { status: 500 });
  }
}
