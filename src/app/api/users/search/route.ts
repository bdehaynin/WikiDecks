/**
 * app/api/users/search/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/search?q=…` - player directory for friend search.
 *
 * Returns up to 30 username matches with avatar, level and collection size
 * plus the caller's relationship to each (`none` | `pending_out` |
 * `pending_in` | `friends` | `self`), so the UI can show View Profile and
 * Add Friend actions without a second round-trip. Guests get an empty list:
 * the roster is not public.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { avatarCardSelect, toAvatarCardView, type AvatarCardView } from '@/lib/avatar';
import { experienceFor, levelForXp } from '@/lib/levels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface PlayerSearchMatch {
  id: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  level: number;
  cards: number;
  relationship: 'none' | 'pending_out' | 'pending_in' | 'friends' | 'self';
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ players: [] });
  }

  const q = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (q.length < 2) {
    return NextResponse.json({ players: [] });
  }

  try {
    const matches = await prisma.user.findMany({
      where: { username: { contains: q, mode: 'insensitive' } },
      select: {
        id: true,
        username: true,
        avatar: true,
        avatarCardId: true,
        avatarFocalX: true,
        avatarFocalY: true,
        avatarCard: { select: avatarCardSelect },
        collection: {
          select: { card: { select: { atk: true, def: true, rarity: true } } },
        },
        duelsWon: { select: { id: true } },
        _count: { select: { collection: true } },
      },
      orderBy: { username: 'asc' },
      take: 30,
    });

    const ids = matches.map((match) => match.id);
    const relations = await prisma.friendship.findMany({
      where: {
        OR: [
          { requesterId: userId, addresseeId: { in: ids } },
          { addresseeId: userId, requesterId: { in: ids } },
        ],
      },
      select: { requesterId: true, addresseeId: true, status: true },
    });

    const players: PlayerSearchMatch[] = matches.map((match) => {
      const xp = experienceFor(
        match.collection.map((row) => row.card),
        match.duelsWon.length,
      );
      const relation = relations.find(
        (row) => row.requesterId === match.id || row.addresseeId === match.id,
      );
      return {
        id: match.id,
        username: match.username,
        avatar: match.avatar,
        avatarCard: toAvatarCardView(match),
        level: levelForXp(xp).level,
        cards: match._count.collection,
        relationship:
          match.id === userId
            ? 'self'
            : relation?.status === 'ACCEPTED'
              ? 'friends'
              : relation?.requesterId === userId
                ? 'pending_out'
                : relation
                  ? 'pending_in'
                  : 'none',
      };
    });

    return NextResponse.json({ players });
  } catch (error) {
    console.error('[users/search] failed:', error);
    return NextResponse.json({ error: 'Could not search players.' }, { status: 500 });
  }
}
