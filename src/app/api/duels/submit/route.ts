/**
 * app/api/duels/submit/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/duels/submit` — answer the quiz, resolve the duel, mint rewards.
 *
 * Body: `{ "duelId": "...", "answers": [0, 2, 1] }`.
 *
 * Only the challenger may submit: PvP opponents are auto-fielded champions,
 * not participants, so there is no second submitter and no accept step. Only
 * PENDING duels resolve — replaying a submission against a COMPLETED duel
 * returns the stored result instead of minting rewards twice.
 *
 * Rewards move in the same transaction as the COMPLETED stamp: a crash
 * cannot pay without recording, and a retry cannot pay twice (the second
 * attempt finds status COMPLETED and replays the stored outcome).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { duelRewards, gradeQuiz, resolveDuel, BOT_ID, type DuelWinner } from '@/lib/duels';
import { parseStoredQuiz } from '@/lib/server/duels';
import { computePower } from '@/lib/scoring';

export const runtime = 'nodejs';
/** Never cache: this endpoint mints coins. */
export const dynamic = 'force-dynamic';

interface SubmitBody {
  duelId?: unknown;
  answers?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function parseAnswers(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  if (
    !value.every(
      (entry) => Number.isInteger(entry) && (entry as number) >= 0 && (entry as number) <= 2,
    )
  ) {
    return null;
  }
  return [value[0] as number, value[1] as number, value[2] as number];
}

export async function POST(request: Request) {
  // 1. Authentication, before any database work.
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to submit duel answers.', 401);
  }

  let body: SubmitBody;
  try {
    body = (await request.json()) as SubmitBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const duelId = typeof body.duelId === 'string' ? body.duelId : '';
  const answers = parseAnswers(body.answers);
  if (!duelId) return fail('duelId is required.', 400);
  if (!answers) return fail('answers must be an array of 3 option indices (0, 1 or 2).', 400);

  try {
    const duel = await prisma.duel.findUnique({ where: { id: duelId } });
    if (!duel) return fail('Duel not found.', 404);
    if (duel.challengerId !== userId) {
      return fail('Only the challenger answers this duel.', 403);
    }

    if (duel.status === 'COMPLETED') {
      // Replay, don't re-mint: return the stored outcome.
      return NextResponse.json({
        duelId: duel.id,
        replayed: true,
        challengerScore: duel.challengerScore,
        opponentScore: duel.opponentScore,
        winner: winnerLabel(duel.winnerId, duel.challengerId, duel.opponentId),
        winnerId: duel.winnerId,
      });
    }
    if (duel.status !== 'PENDING') {
      return fail(`Duel is ${duel.status.toLowerCase()}, not answerable.`, 409);
    }

    const questions = parseStoredQuiz(duel.quiz);
    if (!questions || questions.length !== 3) {
      // Corrupt ledger row: fail loudly rather than grading against nothing.
      console.error('[duels/submit] corrupt quiz on duel:', duel.id);
      return fail('This duel is corrupted and cannot be resolved.', 500);
    }

    const [challenger, opponent] = await Promise.all([
      prisma.card.findUnique({ where: { id: duel.challengerCardId } }),
      prisma.card.findUnique({ where: { id: duel.opponentCardId } }),
    ]);
    if (!challenger || !opponent) {
      return fail('A duelling card no longer exists.', 410);
    }

    const challengerCorrect = gradeQuiz(questions, answers);
    const resolution = resolveDuel({
      challengerAtk: challenger.atk,
      challengerDef: challenger.def,
      challengerPower: computePower(challenger.atk, challenger.def, challenger.rarity),
      opponentAtk: opponent.atk,
      opponentDef: opponent.def,
      opponentPower: computePower(opponent.atk, opponent.def, opponent.rarity),
      challengerCorrect,
      // Bots and auto-fielded champions answer no quiz.
      opponentCorrect: 0,
    });

    // Reward bounty scales with the *loser's* card: beating a Legendary pays.
    const loserRarity = resolution.winner === 'opponent' ? challenger.rarity : opponent.rarity;
    const rewards = duelRewards(resolution.winner, loserRarity);

    const winnerUserId: string | null =
      resolution.winner === 'challenger'
        ? duel.challengerId
        : resolution.winner === 'opponent' && duel.opponentId !== BOT_ID
          ? duel.opponentId
          : null;

    const result = await prisma.$transaction(async (tx) => {
      await tx.duel.update({
        where: { id: duel.id, status: 'PENDING' },
        data: {
          status: 'COMPLETED',
          challengerScore: resolution.challengerScore,
          opponentScore: resolution.opponentScore,
          winnerId: winnerUserId,
        },
      });

      // Coins follow the winner label, not the submitter: on a challenger win
      // they take winnerCoins, on a loss loserCoins, on a draw each side
      // takes the draw purse (minted — the opponent loses nothing).
      const challengerCoins =
        resolution.winner === 'challenger'
          ? rewards.winnerCoins
          : resolution.winner === 'draw'
            ? rewards.winnerCoins
            : rewards.loserCoins;
      await tx.user.update({
        where: { id: duel.challengerId },
        data: { coins: { increment: challengerCoins } },
      });

      let opponentCoins = 0;
      if (duel.opponentId !== BOT_ID) {
        opponentCoins =
          resolution.winner === 'opponent'
            ? rewards.winnerCoins
            : resolution.winner === 'draw'
              ? rewards.loserCoins
              : rewards.loserCoins;
        await tx.user.update({
          where: { id: duel.opponentId },
          data: { coins: { increment: opponentCoins } },
        });
      }

      return { challengerCoins, opponentCoins };
    });

    return NextResponse.json({
      duelId: duel.id,
      replayed: false,
      challengerScore: resolution.challengerScore,
      opponentScore: resolution.opponentScore,
      challengerCorrect: resolution.challengerCorrect,
      winner: resolution.winner,
      winnerId: winnerUserId,
      rewards: {
        winnerCoins: rewards.winnerCoins,
        loserCoins: rewards.loserCoins,
        challengerGranted: result.challengerCoins,
        opponentGranted: result.opponentCoins,
      },
    });
  } catch (error) {
    // P2025 (record-not-found on the conditional update) means a concurrent
    // submit already completed this duel: surface as a replay, not a 500.
    if (error instanceof Error && error.message.includes('Record to update not found')) {
      const duel = await prisma.duel.findUnique({ where: { id: duelId } });
      if (duel?.status === 'COMPLETED') {
        return NextResponse.json({
          duelId: duel.id,
          replayed: true,
          challengerScore: duel.challengerScore,
          opponentScore: duel.opponentScore,
          winner: winnerLabel(duel.winnerId, duel.challengerId, duel.opponentId),
          winnerId: duel.winnerId,
        });
      }
    }
    console.error('[duels/submit] failed:', error);
    return fail('Could not resolve the duel.', 500);
  }
}

/** Winner label from stored ids (used for replay responses). */
function winnerLabel(
  winnerId: string | null,
  challengerId: string,
  opponentId: string,
): DuelWinner {
  if (!winnerId) return 'draw';
  if (winnerId === challengerId) return 'challenger';
  if (winnerId === opponentId) return 'opponent';
  return 'draw';
}
