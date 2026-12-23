/**
 * app/api/user/avatar/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/user/avatar` - the caller's card photo with its saved frame.
 * `POST /api/user/avatar` - set it (`{ cardId, focalX?, focalY? }`) or clear
 * it (`{ removeAvatar: true }`).
 *
 * Setting proves ownership: the caller must hold at least one `UserCard`
 * copy of the article (403 otherwise). Focal axes are integers 0-100
 * (400 otherwise - never clamped, so a broken slider cannot silently store
 * a frame the player never chose). The photo is an article, not a copy, so
 * trading the copy away never orphans it; the UI falls back until re-picked.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { parseAvatarInput } from '@/lib/avatar';
import { getUserAvatar, removeUserAvatar, setUserAvatar } from '@/lib/server/avatar';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to see your photo.', 401);
  }

  try {
    const { avatar } = await getUserAvatar(userId);
    return NextResponse.json({ avatar });
  } catch (error) {
    console.error('[user/avatar] read failed:', error);
    return fail('Could not load your photo.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to change your photo.', 401);
  }

  let body: unknown;
  try {
    body = (await readBody(request)) as unknown;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = parseAvatarInput(body);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'BAD_CARD_ID':
        return fail('cardId is required.', 400);
      case 'BAD_FOCAL_X':
      case 'BAD_FOCAL_Y':
        return fail('Focal coordinates must be integers from 0 to 100.', 400);
      case 'EMPTY_BODY':
        return fail('Request body must be valid JSON.', 400);
    }
  }

  try {
    if (parsed.input.kind === 'remove') {
      const result = await removeUserAvatar(userId);
      return NextResponse.json({ avatar: result.avatar });
    }

    const result = await setUserAvatar(
      userId,
      parsed.input.cardId,
      parsed.input.focalX,
      parsed.input.focalY,
    );
    switch (result.kind) {
      case 'card_not_found':
        return fail('That card does not exist.', 404);
      case 'not_owned':
        return fail('You can only feature cards you own.', 403);
      case 'ok':
        return NextResponse.json({ avatar: result.avatar });
    }
  } catch (error) {
    console.error('[user/avatar] write failed:', error);
    return fail('Could not save your photo.', 500);
  }
}
