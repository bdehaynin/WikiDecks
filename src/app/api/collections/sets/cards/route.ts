import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { getCollectionSetCards } from '@/lib/server/collections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see set cards.' }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const category = params.get('category')?.trim() ?? '';
  const rarity = params.get('rarity');
  if (rarity && !(RARITY_TIERS as readonly string[]).includes(rarity)) {
    return NextResponse.json({ error: 'Unknown rarity.' }, { status: 400 });
  }

  try {
    const result = await getCollectionSetCards(userId, {
      category,
      search: params.get('q') ?? '',
      rarity: rarity as RarityTier | null,
      cursor: params.get('cursor'),
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Invalid collection')) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('[collections/sets/cards] failed:', error);
    return NextResponse.json({ error: 'Could not load collection cards.' }, { status: 500 });
  }
}
