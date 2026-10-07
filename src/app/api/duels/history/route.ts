/**
 * app/api/duels/history/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/duels/history` — the signed-in player's recent duels.
 *
 * Query params: `limit` (default 20, capped at 50).
 *
 * Opponents resolve to a display label: `"BOT"` stays as-is, user ids resolve
 * to usernames in one batched query. Cards resolve to titles the same way.
 * PENDING duels (quiz never submitted) are included with a null outcome so
 * the UI can offer to resume them.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { RARITY_LABELS } from '@/lib/scoring';
import { parseStoredMatch } from '@/lib/server/duels';
import { BOT_ID, type DuelWinner } from '@/lib/duels';

export const runtime = 'nodejs';
/** Personal data: never cache. */
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to view duel history.' },
      { status: 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const rawLimit = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );

  try {
    const duels = await prisma.duel.findMany({
      where: { challengerId: userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        challengerId: true,
        opponentId: true,
        challengerCardId: true,
        opponentCardId: true,
        status: true,
        winnerId: true,
        challengerScore: true,
        opponentScore: true,
        createdAt: true,
        quiz: true,
      },
    });

    // Batch-resolve opponent labels and card titles (no N+1). Round cards
    // join the same lookup: v2 envelopes name all six pairings.
    const rivalIds = [
      ...new Set(duels.map((duel) => duel.opponentId).filter((id) => id !== BOT_ID)),
    ];
    const envelopes = new Map(duels.map((duel) => [duel.id, parseStoredMatch(duel.quiz)]));
    const cardIds = [
      ...new Set(
        duels.flatMap((duel) => {
          const envelope = envelopes.get(duel.id);
          const roundIds = envelope
            ? envelope.rounds.flatMap((round) => [round.challengerCardId, round.opponentCardId])
            : [];
          return [duel.challengerCardId, duel.opponentCardId, ...roundIds];
        }),
      ),
    ];

    const [rivals, cards] = await Promise.all([
      rivalIds.length > 0
        ? prisma.user.findMany({
            where: { id: { in: rivalIds } },
            select: { id: true, username: true },
          })
        : Promise.resolve([]),
      cardIds.length > 0
        ? prisma.card.findMany({
            where: { id: { in: cardIds } },
            select: { id: true, displayTitle: true, rarity: true },
          })
        : Promise.resolve([]),
    ]);

    const rivalNames = new Map(rivals.map((rival) => [rival.id, rival.username]));
    const cardById = new Map(cards.map((card) => [card.id, card]));

    /** Per-round titles + stored scores for 3v3 duels (null for legacy). */
    function roundsFor(duelId: string) {
      const envelope = envelopes.get(duelId);
      if (!envelope) return null;
      return envelope.rounds.map((round) => ({
        challengerTitle: cardById.get(round.challengerCardId)?.displayTitle ?? '?',
        opponentTitle: cardById.get(round.opponentCardId)?.displayTitle ?? '?',
        challengerScore: round.result?.challengerScore ?? 0,
        opponentScore: round.result?.opponentScore ?? 0,
        challengerCorrect: round.result?.challengerCorrect ?? null,
      }));
    }

    return NextResponse.json({
      duels: duels.map((duel) => {
        const challengerCard = cardById.get(duel.challengerCardId);
        const opponentCard = cardById.get(duel.opponentCardId);
        const winner: DuelWinner | null =
          duel.status !== 'COMPLETED'
            ? null
            : !duel.winnerId
              ? 'draw'
              : duel.winnerId === duel.challengerId
                ? 'challenger'
                : 'opponent';
        return {
          id: duel.id,
          status: duel.status,
          isBot: duel.opponentId === BOT_ID,
          opponent:
            duel.opponentId === BOT_ID
              ? 'BOT'
              : (rivalNames.get(duel.opponentId) ?? 'Unknown player'),
          challengerCard: challengerCard
            ? {
                displayTitle: challengerCard.displayTitle,
                rarity: challengerCard.rarity,
                rarityLabel: RARITY_LABELS[challengerCard.rarity],
              }
            : null,
          opponentCard: opponentCard
            ? {
                displayTitle: opponentCard.displayTitle,
                rarity: opponentCard.rarity,
                rarityLabel: RARITY_LABELS[opponentCard.rarity],
              }
            : null,
          challengerScore: duel.challengerScore,
          opponentScore: duel.opponentScore,
          winner,
          rounds: roundsFor(duel.id),
          createdAt: duel.createdAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    console.error('[duels/history] failed:', error);
    return NextResponse.json({ error: 'Could not load duel history.' }, { status: 500 });
  }
}
