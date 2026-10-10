/**
 * app/api/user/settings/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/user/settings` - the caller's account-backed preferences.
 * `POST /api/user/settings` - store them (`{ blurArtwork?: boolean }`).
 *
 * Only the blur switch lives here today: it follows the account across
 * devices, while the device-local `localStorage` mirror stays as the
 * signed-out fallback and instant first paint (the server value wins
 * whenever it loads). Unknown keys are ignored, never stored.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to see your settings.', 401);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { blurArtwork: true },
    });
    if (!user) return fail('Account no longer exists.', 401);
    return NextResponse.json({ settings: { blurArtwork: user.blurArtwork } });
  } catch (error) {
    console.error('[user/settings] read failed:', error);
    return fail('Could not load your settings.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to change your settings.', 401);
  }

  let body: { blurArtwork?: unknown };
  try {
    body = (await request.json()) as { blurArtwork?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  if (body.blurArtwork !== undefined && typeof body.blurArtwork !== 'boolean') {
    return fail('blurArtwork must be a boolean.', 400);
  }

  try {
    const user = await prisma.user.update({
      where: { id: userId },
      data: body.blurArtwork === undefined ? {} : { blurArtwork: body.blurArtwork },
      select: { blurArtwork: true },
    });
    return NextResponse.json({ settings: { blurArtwork: user.blurArtwork } });
  } catch (error) {
    console.error('[user/settings] write failed:', error);
    return fail('Could not save your settings.', 500);
  }
}
