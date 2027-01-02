/**
 * app/api/users/inventory/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/inventory?userId=…` - another player's public card
 * inventory for the trade picker and the profile collection tab.
 *
 * Public (like the guild directory and leaderboard): proposing a fair swap
 * requires seeing what the other side holds. Only card data is exposed -
 * never coins, email or subscription state. Returns the owned-copy ids
 * (`userCardId`) because trade proposals pin exact copies.
 *
 * Query parameters: `q` (title/wiki/snippet/collection search), `tag`
 * (exact player tag), `category` (exact collection/VTE set), `categoryText`
 * (any collection whose name contains the text), `rarity`
 * (exact tier, e.g. `RARE`), `sort`
 * (`rarity`, `name`, `date-added`), `limit` (page size, default 200),
 * `offset` (paging cursor - reset
 * it whenever the filters change), `missing=1` (only cards the reader has no copy of).
 */

import { getCurrentUserId } from '@/lib/auth/session';
import { canViewProfile } from '@/lib/server/profile-access';
import { NextResponse } from 'next/server';

import { wishedAmong } from '@/lib/server/friends-want';
import { getPublicInventory } from '@/lib/server/trades';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LIMIT_NOTE = 'Paginated public inventory (default 200 most recent).';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const userId = searchParams.get('userId')?.trim() ?? '';
  if (!userId) {
    return NextResponse.json({ error: 'userId is required.' }, { status: 400 });
  }

  const q = searchParams.get('q')?.trim() ?? '';
  const tag = searchParams.get('tag')?.trim() ?? '';
  const category = searchParams.get('category')?.trim() ?? '';
  const categoryText = searchParams.get('categoryText')?.trim() ?? '';
  const requestedRarity = searchParams.get('rarity')?.trim() ?? '';
  const rarity = (RARITY_TIERS as readonly string[]).includes(requestedRarity)
    ? (requestedRarity as RarityTier)
    : null;
  const requestedSort = searchParams.get('sort');
  const sort =
    requestedSort === 'rarity' || requestedSort === 'name' || requestedSort === 'best'
      ? requestedSort
      : 'date-added';
  const limitParam = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const offsetParam = Number.parseInt(searchParams.get('offset') ?? '', 10);

  try {
    const readerId = await getCurrentUserId();
    if (!(await canViewProfile(userId, readerId)))
      return NextResponse.json(
        { error: 'This profile is private or unavailable.' },
        { status: 403 },
      );
    const result = await getPublicInventory(userId, {
      ...(q ? { q } : {}),
      ...(tag ? { tag } : {}),
      ...(category ? { category } : {}),
      ...(categoryText ? { categoryText } : {}),
      ...(rarity ? { rarity } : {}),
      ...(readerId && searchParams.get('missing') === '1' ? { missingFrom: readerId } : {}),
      ...(readerId && searchParams.get('wished') === '1' ? { wishedBy: readerId } : {}),
      sort,
      ...(searchParams.get('facets') === '0' ? { facets: false } : {}),
      ...(searchParams.get('piles') === '1' ? { piles: true } : {}),
      ...(Number.isFinite(limitParam) ? { limit: limitParam } : {}),
      ...(Number.isFinite(offsetParam) ? { offset: Math.min(offsetParam, 1_000_000) } : {}),
    });
    if (!result.user) {
      return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
    }
    // A trade being built: which of them the reader wishes for.
    const wantedIds =
      readerId && searchParams.get('marks') === '1'
        ? await wishedAmong(
            readerId,
            result.cards.map((row) => row.card.id),
          )
        : undefined;
    return NextResponse.json({
      ...result,
      ...(wantedIds ? { wantedIds } : {}),
      note: LIMIT_NOTE,
    });
  } catch (error) {
    console.error('[users/inventory] failed:', error);
    return NextResponse.json({ error: 'Could not load that inventory.' }, { status: 500 });
  }
}
