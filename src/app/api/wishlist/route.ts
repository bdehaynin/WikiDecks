/**
 * app/api/wishlist/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/wishlist?userId=…` - public wanted-article list for the profile
 * Wishlist tab. Card data only; the viewer needs no session.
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
    if (!(await canViewProfile(userId, await getCurrentUserId())))
      return NextResponse.json(
        { error: 'This profile is visible to friends only, or is unavailable.' },
        { status: 403 },
      );
    const result = await listWishlist(userId);
    if (!result.user) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[wishlist] list failed:', error);
    return NextResponse.json({ error: 'Could not load that wishlist.' }, { status: 500 });
  }
}
