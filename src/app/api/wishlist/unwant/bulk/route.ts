/**
 * app/api/wishlist/unwant/bulk/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/wishlist/unwant/bulk` - stop wanting many articles at once.
 *
 * Body, one of:
 *   `{ "wikiTitles": ["…", …] }`  1-500 titles
 *   `{ "category": "…" }`         every article of a collection set
 *   `{ "all": true }`             the whole wishlist
 *
 * Mirrors the bulk adds (`/want/bulk`, `/want/category`) so a wishlist filled
 * in one click can be emptied in one click.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { isCollectionSetCategory } from '@/lib/categories/popular';
import { removeWishlistBulk, WISHLIST_BULK_MAX } from '@/lib/server/wishlist';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in.', 401);

  let body: { wikiTitles?: unknown; category?: unknown; all?: unknown };
  try {
    body = (await readBody(request)) as typeof body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return fail('Request body must be a JSON object.', 400);
    }
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  let target: Parameters<typeof removeWishlistBulk>[1];
  if (body.all === true) {
    target = { all: true };
  } else if (typeof body.category === 'string') {
    const category = body.category.trim();
    if (!category || category.length > 120 || !isCollectionSetCategory(category)) {
      return fail('A valid collection category is required.', 400);
    }
    target = { category };
  } else if (Array.isArray(body.wikiTitles)) {
    const titles = body.wikiTitles;
    if (
      titles.length === 0 ||
      titles.length > WISHLIST_BULK_MAX ||
      titles.some((title) => typeof title !== 'string' || !title.trim() || title.length > 512)
    ) {
      return fail(`wikiTitles must contain between 1 and ${WISHLIST_BULK_MAX} titles.`, 400);
    }
    target = { wikiTitles: [...new Set((titles as string[]).map((title) => title.trim()))] };
  } else {
    return fail('Send wikiTitles, a category, or all: true.', 400);
  }

  try {
    return NextResponse.json(await removeWishlistBulk(userId, target));
  } catch (error) {
    console.error('[wishlist/unwant/bulk] failed:', error);
    return fail('Could not update your wishlist.', 500);
  }
}
