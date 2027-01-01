/**
 * app/api/users/search/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/search?q=…` - player directory for friend search.
 *
 * Returns up to 30 username matches with avatar and collection size
 * plus the caller's relationship to each (`none` | `pending_out` |
 * `pending_in` | `friends` | `self`), so the UI can show View Profile and
 * Add Friend actions without a second round-trip. Guests get an empty list:
 * the roster is not public.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { avatarCardSelect, toAvatarCardView, type AvatarCardView } from '@/lib/avatar';
import { likeLiteral } from '@/lib/search-text';
import { tieShown } from '@/lib/social';
import { ownedCardCounts } from '@/lib/server/page-counts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_RESULTS = 30;

export interface PlayerSearchMatch {
  id: string;
  username: string;
  avatar: string | null;
  avatarCard: AvatarCardView | null;
  /** Null when the player keeps their profile private. */
  cards: number | null;
  relationship: 'none' | 'pending_out' | 'pending_in' | 'friends' | 'self';
}

const SHOWN_AS = {
  none: 'none',
  pending_outgoing: 'pending_out',
  pending_incoming: 'pending_in',
  friends: 'friends',
} as const;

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
    const select = {
      id: true,
      username: true,
      profilePublic: true,
      avatar: true,
      avatarCardId: true,
      avatarFocalX: true,
      avatarFocalY: true,
      avatarFrame: true,
      avatarCard: { select: avatarCardSelect },
    } as const;
    // `_` is common in names and means "any letter" in a LIKE search, which is what Prisma runs.
    const text = likeLiteral(q);
    // Names that start with the text come first, the shortest (an exact match) at the top;
    // then names that only contain it. Game-run accounts (house and bots) never show.
    const [starting, containing] = await Promise.all([
      prisma.user.findMany({
        where: { username: { startsWith: text, mode: 'insensitive' }, isHouse: false },
        select,
        orderBy: { username: 'asc' },
        take: MAX_RESULTS,
      }),
      prisma.user.findMany({
        where: { username: { contains: text, mode: 'insensitive' }, isHouse: false },
        select,
        orderBy: { username: 'asc' },
        take: MAX_RESULTS,
      }),
    ]);
    const matches = [
      ...new Map([...starting, ...containing].map((player) => [player.id, player])).values(),
    ].slice(0, MAX_RESULTS);

    const ids = matches.map((match) => match.id);
    const [cardCounts, relations] = await Promise.all([
      ownedCardCounts(ids),
      prisma.friendship.findMany({
        where: {
          OR: [
            { requesterId: userId, addresseeId: { in: ids } },
            { addresseeId: userId, requesterId: { in: ids } },
          ],
        },
        select: { id: true, requesterId: true, addresseeId: true, status: true },
      }),
    ]);

    const players: PlayerSearchMatch[] = matches.map((match) => {
      const tie = tieShown(userId, match.id, relations);
      return {
        id: match.id,
        username: match.username,
        avatar: match.avatar,
        avatarCard: toAvatarCardView(match),
        cards:
          match.profilePublic || match.id === userId || tie === 'friends'
            ? (cardCounts.get(match.id) ?? 0)
            : null,
        relationship: match.id === userId ? 'self' : SHOWN_AS[tie],
      };
    });

    return NextResponse.json({ players });
  } catch (error) {
    console.error('[users/search] failed:', error);
    return NextResponse.json({ error: 'Could not search players.' }, { status: 500 });
  }
}
