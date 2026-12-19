/**
 * app/api/user/settings/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/user/settings` - the caller's account-backed preferences.
 * `POST /api/user/settings` - store them (`{ blurArtwork?, soundEnabled?,
 *   allowStrangerMessages?, allowStrangerChallenges?, allowStrangerTrades?,
 *   emailOutbid?,
 *   emailSold?, emailStreak?, emailFreePack? }`, all booleans).
 *
 * Account preferences follow players across devices, while device-local
 * `localStorage` mirrors stay as the signed-out fallback and instant first
 * paint (the server value wins whenever it loads). Unknown keys are ignored.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { parseBlockedWords } from '@/lib/content-preferences';
import { EMAIL_PREFERENCE_LIST } from '@/lib/email-preferences';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SETTINGS_SELECT = {
  blurArtwork: true,
  blockedWords: true,
  soundEnabled: true,
  allowStrangerMessages: true,
  allowStrangerChallenges: true,
  allowStrangerTrades: true,
  emailOutbid: true,
  emailSold: true,
  emailStreak: true,
  emailFreePack: true,
} as const;

/** Boolean settings a player can change here, beyond the blocked-word list. */
const BOOLEAN_KEYS = [
  'blurArtwork',
  'soundEnabled',
  'allowStrangerMessages',
  'allowStrangerChallenges',
  'allowStrangerTrades',
  ...EMAIL_PREFERENCE_LIST,
] as const;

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
      select: SETTINGS_SELECT,
    });
    if (!user) return fail('Account no longer exists.', 401);
    return NextResponse.json({
      settings: {
        blurArtwork: user.blurArtwork,
        blockedWords: user.blockedWords ?? [],
        soundEnabled: user.soundEnabled,
        allowStrangerMessages: user.allowStrangerMessages,
        allowStrangerChallenges: user.allowStrangerChallenges,
        allowStrangerTrades: user.allowStrangerTrades,
        emailOutbid: user.emailOutbid,
        emailSold: user.emailSold,
        emailStreak: user.emailStreak,
        emailFreePack: user.emailFreePack,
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

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== 'object') return fail('Invalid settings.', 400);
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const booleans: Partial<Record<(typeof BOOLEAN_KEYS)[number], boolean>> = {};
  for (const key of BOOLEAN_KEYS) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return fail(`${key} must be a boolean.`, 400);
    booleans[key] = value;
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
        ...booleans,
        ...(blockedWords === undefined ? {} : { blockedWords }),
      },
      select: SETTINGS_SELECT,
    });
    return NextResponse.json({
      settings: {
        blurArtwork: user.blurArtwork,
        blockedWords: user.blockedWords ?? [],
        soundEnabled: user.soundEnabled,
        allowStrangerMessages: user.allowStrangerMessages,
        allowStrangerChallenges: user.allowStrangerChallenges,
        allowStrangerTrades: user.allowStrangerTrades,
        emailOutbid: user.emailOutbid,
        emailSold: user.emailSold,
        emailStreak: user.emailStreak,
        emailFreePack: user.emailFreePack,
      },
    });
  } catch (error) {
    console.error('[user/settings] write failed:', error);
    return fail('Could not save your settings.', 500);
  }
}
