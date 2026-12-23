/**
 * app/api/user/showcase/update/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/user/showcase/update` - curate the profile frame.
 *
 * Body: `{ cardIds?: [...], themeId?: "…" }` (both optional; omitted keys
 * keep their stored values, an explicit empty `cardIds` clears the picks).
 * Picks must all be copies the caller holds, at most their unlocked slots
 * (400/403 otherwise). Selecting a locked theme buys it first out of the
 * same wallet when affordable (402 otherwise) - one route, one wallet, so
 * the frame and the coins can never disagree.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { parseShowcaseUpdate } from '@/lib/showcase';
import { updateShowcase } from '@/lib/server/showcase';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to curate your showcase.', 401);
  }

  let body: unknown;
  try {
    body = (await readBody(request)) as unknown;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = parseShowcaseUpdate(body);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'BAD_CARDS':
        return fail('Showcase cards must be a list of owned copy ids.', 400);
      case 'DUPLICATE_CARDS':
        return fail('Each showcase slot needs a different card.', 400);
      case 'BAD_THEME':
        return fail('That theme does not exist.', 400);
      case 'EMPTY_BODY':
        return fail('Request body must be valid JSON.', 400);
    }
  }

  try {
    const result = await updateShowcase(userId, parsed.input.cardIds, parsed.input.themeId);
    switch (result.kind) {
      case 'not_found':
        return fail('Account no longer exists.', 401);
      case 'too_many':
        return fail(
          `That showcase holds ${result.max} cards. Grow your collection to unlock another gallery.`,
          400,
          {
            max: result.max,
          },
        );
      case 'not_owned':
        return fail('You can only feature cards you own.', 403);
      case 'insufficient_funds':
        return fail(`That theme costs ${result.required} WikiCoins.`, 402, {
          required: result.required,
          balance: result.balance,
        });
      case 'ok':
        return NextResponse.json({
          showcase: result.showcase,
          coins: result.coins,
          purchasedTheme: result.purchasedTheme,
        });
    }
  } catch (error) {
    console.error('[user/showcase/update] failed:', error);
    return fail('Could not save your showcase.', 500);
  }
}
