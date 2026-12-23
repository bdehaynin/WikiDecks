/**
 * `POST /api/packs/rotation/album` - claim one step of a theme album.
 *
 * Body: `{ "slug": "volcanoes", "cards": 10 }`. The player must own that many
 * distinct cards of the theme at claim time (checked again in the
 * transaction). A double submit hits the unique claim row and gets a 409.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimThemeAlbumStep } from '@/lib/server/theme-album';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('Sign in first.', 401);

  let body: { slug?: unknown; cards?: unknown };
  try {
    body = (await readBody(request)) as { slug?: unknown; cards?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const cards = typeof body.cards === 'number' ? body.cards : NaN;
  if (!slug || !Number.isInteger(cards)) return fail('slug and cards are required.', 400);

  try {
    const result = await claimThemeAlbumStep(userId, slug, cards);
    switch (result.kind) {
      case 'not_found':
        return fail('No such album step.', 404);
      case 'not_enough':
        return fail(`You own ${result.owned} of the ${result.needed} cards needed.`, 409, {
          code: 'NOT_ENOUGH_CARDS',
          owned: result.owned,
          needed: result.needed,
        });
      case 'already_claimed':
        return fail('That reward was already claimed.', 409, { code: 'ALREADY_CLAIMED' });
      case 'ok':
        return NextResponse.json(
          { reward: result.reward, coins: result.coins, title: result.title },
          { status: 201 },
        );
    }
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      return fail('That reward was already claimed.', 409, { code: 'ALREADY_CLAIMED' });
    }
    console.error('[packs/rotation/album] failed:', error);
    return fail('Could not claim the reward.', 500);
  }
}
