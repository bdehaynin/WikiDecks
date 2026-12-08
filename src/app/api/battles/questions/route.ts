/**
 * app/api/battles/questions/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/battles/questions?cardId=…` - the QCM set for one card.
 *
 * Generated from the card's own article data (title, stats, snippet,
 * categories) and cached per card, so the preview, the tactical table and
 * the group stage all ask identical questions. Answer keys never leave the
 * server: grading always runs against the stored round quiz.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { getCachedQuiz } from '@/lib/server/battles';
import { publicBattleQuiz, tacticalQuestionsForRarity } from '@/lib/battles';

export const runtime = 'nodejs';
/** Room for on-demand trivia generation, which runs after the response. */
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  const cardId = new URL(request.url).searchParams.get('cardId')?.trim() ?? '';
  if (!cardId) {
    return NextResponse.json({ error: 'cardId is required.' }, { status: 400 });
  }

  try {
    const card = await prisma.card.findUnique({
      where: { id: cardId },
      select: {
        id: true,
        displayTitle: true,
        atk: true,
        def: true,
        pageviews: true,
        snippet: true,
        categories: true,
        rarity: true,
      },
    });
    if (!card) {
      return NextResponse.json({ error: 'Card not found.' }, { status: 404 });
    }

    const count = tacticalQuestionsForRarity(card.rarity);
    const quiz = await getCachedQuiz(card, count);
    return NextResponse.json({
      cardId: card.id,
      displayTitle: card.displayTitle,
      rarity: card.rarity,
      questions: publicBattleQuiz(quiz),
      questionCount: quiz.length,
    });
  } catch (error) {
    console.error('[battles/questions] failed:', error);
    return NextResponse.json({ error: 'Could not build questions.' }, { status: 500 });
  }
}
