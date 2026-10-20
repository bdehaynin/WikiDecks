/**
 * app/api/user/settings/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/user/settings` - the caller's account-backed preferences.
 * `POST /api/user/settings` - store them (`{ blurArtwork?: boolean, soundEnabled?: boolean }`).
 *
 * Account preferences follow players across devices, while device-local
 * `localStorage` mirrors stay as the signed-out fallback and instant first
 * paint (the server value wins whenever it loads). Unknown keys are ignored.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { parseBlockedWords } from '@/lib/content-preferences';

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
      select: { blurArtwork: true, blockedWords: true, soundEnabled: true },
    });
    if (!user) return fail('Account no longer exists.', 401);
    return NextResponse.json({
      settings: {
        blurArtwork: user.blurArtwork,
        blockedWords: user.blockedWords ?? [],
        soundEnabled: user.soundEnabled,
      },
    });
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

  let body: { blurArtwork?: unknown; soundEnabled?: unknown; blockedWords?: unknown };
  try {
    body = (await request.json()) as {
      blurArtwork?: unknown;
      soundEnabled?: unknown;
      blockedWords?: unknown;
    };
    if (!body || typeof body !== 'object') return fail('Invalid settings.', 400);
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  if (body.blurArtwork !== undefined && typeof body.blurArtwork !== 'boolean') {
    return fail('blurArtwork must be a boolean.', 400);
  }
  if (body.soundEnabled !== undefined && typeof body.soundEnabled !== 'boolean') {
    return fail('soundEnabled must be a boolean.', 400);
  }

  try {
    let blockedWords: string[] | undefined;
    try {
      if (body.blockedWords !== undefined) blockedWords = parseBlockedWords(body.blockedWords);
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Invalid blocked words.', 400);
    }
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(body.blurArtwork === undefined ? {} : { blurArtwork: body.blurArtwork }),
        ...(body.soundEnabled === undefined ? {} : { soundEnabled: body.soundEnabled }),
        ...(blockedWords === undefined ? {} : { blockedWords }),
      },
      select: { blurArtwork: true, blockedWords: true, soundEnabled: true },
    });
    return NextResponse.json({
      settings: {
        blurArtwork: user.blurArtwork,
        blockedWords: user.blockedWords ?? [],
        soundEnabled: user.soundEnabled,
      },
    });
  } catch (error) {
    console.error('[user/settings] write failed:', error);
    return fail('Could not save your settings.', 500);
  }
}
