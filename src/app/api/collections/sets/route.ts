/**
 * app/api/collections/sets/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/collections/sets` - every category set with the caller's
 * progress, coin reward and claim state. Claimable sets sort first.
 * Visitors get the same list with no progress, so All collections works as
 * a public index like the Catalog.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getCollectionSets } from '@/lib/server/collections';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();

  try {
    return NextResponse.json(await getCollectionSets(userId));
  } catch (error) {
    console.error('[collections/sets] failed:', error);
    return NextResponse.json({ error: 'Could not load collection sets.' }, { status: 500 });
  }
}
