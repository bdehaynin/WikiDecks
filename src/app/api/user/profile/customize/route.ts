/**
 * app/api/user/profile/customize/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/user/profile/customize` - the titles, badges and frames the
 * caller has earned.
 * `POST /api/user/profile/customize` - save the whole choice at once:
 * `{ cover: { cardId, focalY } | null, title, badges, frame }`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { parseCustomization } from '@/lib/profile-customization';
import { customizationOptions, saveCustomization } from '@/lib/server/profile-customization';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in to customize your profile.', 401);
  try {
    const options = await customizationOptions(userId);
    if (!options) return fail('Your session has expired. Sign in again.', 401);
    return NextResponse.json(options);
  } catch (error) {
    console.error('[user/profile/customize] read failed:', error);
    return fail('Could not load your choices.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in to customize your profile.', 401);

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }
  const input = parseCustomization(body);
  if (!input) return fail('Some of these choices are not valid.', 400);

  try {
    switch (await saveCustomization(userId, input)) {
      case 'no_user':
        return fail('Your session has expired. Sign in again.', 401);
      case 'cover_not_owned':
        return fail('You can only use a card you own as your cover.', 403);
      case 'not_earned':
        return fail('You have not earned one of these yet.', 403);
      case 'ok':
        return NextResponse.json({ ok: true });
    }
  } catch (error) {
    console.error('[user/profile/customize] write failed:', error);
    return fail('Could not save your profile.', 500);
  }
}
