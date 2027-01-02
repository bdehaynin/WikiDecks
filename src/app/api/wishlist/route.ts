/**
 * app/api/wishlist/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/wishlist?userId=…&limit=60&offset=0&q=…` - public wanted-article
 * list for the profile Wishlist tab and the Collection Wishlist tab, one page
 * at a time with the matching `total`. Card data only; the viewer needs no
 * session.
 */

import { getCurrentUserId } from '@/lib/auth/session';
import { canViewProfile } from '@/lib/server/profile-access';
import { NextResponse } from 'next/server';

import { listWishlist } from '@/lib/server/wishlist';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId')?.trim() ?? '';
  if (!userId) {
    return NextResponse.json({ error: 'userId is required.' }, { status: 400 });
  }

  try {
    const readerId = await getCurrentUserId();
    if (!(await canViewProfile(userId, readerId)))
      return NextResponse.json(
        { error: 'This profile is private or unavailable.' },
        { status: 403 },
      );
    const limit = Number.parseInt(searchParams.get('limit') ?? '', 10);
    const offset = Number.parseInt(searchParams.get('offset') ?? '', 10);
    const q = searchParams.get('q') ?? '';
    const result = await listWishlist(userId, {
      ...(Number.isFinite(limit) ? { limit } : {}),
      ...(Number.isFinite(offset) ? { offset } : {}),
      ...(q.trim() ? { q } : {}),
      ...(readerId && readerId !== userId
        ? { viewerId: readerId, ownedOnly: searchParams.get('owned') === '1' }
        : {}),
      ...(readerId === userId
        ? { withLots: true, ...(searchParams.get('friends') === '1' ? { friendsHave: true } : {}) }
        : {}),
    });
    if (!result.user) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[wishlist] list failed:', error);
    return NextResponse.json({ error: 'Could not load that wishlist.' }, { status: 500 });
  }
}
