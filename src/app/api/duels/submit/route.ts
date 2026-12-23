/**
 * app/api/duels/submit/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/duels/submit` - answer the quizzes, resolve the 3v3 match, mint
 * rewards.
 *
 * Body: `{ "duelId": "...", "answers": [[0, 2], [1], [2, 0, 1, 0]] }` - one
 * answer array per round, each matching its round's issued question count.
 *
 * Only the challenger may submit: PvP opponents are auto-fielded decks, not
 * participants, so there is no second submitter and no accept step. Only
 * PENDING duels resolve - replaying a submission against a COMPLETED duel
 * returns the stored outcome instead of minting rewards twice.
 *
 * Rewards move in the same transaction as the COMPLETED stamp: a crash
 * cannot pay without recording, and a retry cannot pay twice (the second
 * attempt finds status COMPLETED and replays the stored outcome).
 *
 * Legacy single-round duels (issued before the 3v3 upgrade, quiz stored as
 * a bare 3-question array) still resolve on the old path so in-flight duels
 * are never stranded by the deploy.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import {
  DECK_SIZE,
  duelRewards,
  gradeQuiz,
  matchRewards,
  resolveDuel,
  resolveMatch,
  BOT_ID,
  type DuelWinner,
  type QuizQuestion,
} from '@/lib/duels';
import { parseStoredMatch, parseStoredQuiz, type StoredRound } from '@/lib/server/duels';
import { computePower, type RarityTier } from '@/lib/scoring';
import { readBody } from '@/lib/server/read-body';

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

/** One round of answers: indices into that round's 3 options. */
function parseRoundAnswers(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (
    !value.every(
      (entry) => Number.isInteger(entry) && (entry as number) >= 0 && (entry as number) <= 2,
    )
  ) {
    return null;
  }
  return value as number[];
}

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

interface CatalogueCard {
  id: string;
  atk: number;
  def: number;
  rarity: RarityTier;
}

interface RoundResolution {
  challengerScore: number;
  opponentScore: number;
  challengerCorrect: number;
  winner: DuelWinner;
}

function resolveRound(
  questions: QuizQuestion[],
  answers: number[],
  challenger: CatalogueCard,
  opponent: CatalogueCard,
): RoundResolution {
  const challengerCorrect = gradeQuiz(questions, answers);
  const resolution = resolveDuel({
    challengerAtk: challenger.atk,
    challengerDef: challenger.def,
    challengerPower: computePower(challenger.atk, challenger.def, challenger.rarity),
    opponentAtk: opponent.atk,
    opponentDef: opponent.def,
    opponentPower: computePower(opponent.atk, opponent.def, opponent.rarity),
    challengerCorrect,
    // Bots and auto-fielded decks answer no quiz.
    opponentCorrect: 0,
  });
  return {
    challengerScore: resolution.challengerScore,
    opponentScore: resolution.opponentScore,
    challengerCorrect,
    winner: resolution.winner,
  };
}

export async function POST(request: Request) {
  // 1. Authentication, before any database work.
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to submit duel answers.', 401);
  }

  let body: SubmitBody;
  try {
    body = (await readBody(request)) as SubmitBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const duelId = typeof body.duelId === 'string' ? body.duelId : '';
  if (!duelId) return fail('duelId is required.', 400);

  try {
    const duel = await prisma.duel.findUnique({ where: { id: duelId } });
    if (!duel) return fail('Duel not found.', 404);
    if (duel.challengerId !== userId) {
      return fail('Only the challenger answers this duel.', 403);
    }

    const stored = parseStoredMatch(duel.quiz);

    if (duel.status === 'COMPLETED') {
      // Replay, don't re-mint: return the stored outcome.
      return NextResponse.json({
        duelId: duel.id,
        replayed: true,
        challengerScore: duel.challengerScore,
        opponentScore: duel.opponentScore,
        challengerCorrect: totalCorrect(stored),
        winner: winnerLabel(duel.winnerId, duel.challengerId, duel.opponentId),
        winnerId: duel.winnerId,
        rounds: replayRounds(stored, duel.challengerId, duel.opponentId),
      });
    }
    if (duel.status !== 'PENDING') {
      return fail(`Duel is ${duel.status.toLowerCase()}, not answerable.`, 409);
    }

    if (stored) {
      return resolveMatchDuel(duel, stored, body.answers);
    }
    return resolveLegacyDuel(duel, body.answers);
  } catch (error) {
    // P2025 (record-not-found on the conditional update) means a concurrent
    // submit already completed this duel: surface as a replay, not a 500.
    if (error instanceof Error && error.message.includes('Record to update not found')) {
      const duel = await prisma.duel.findUnique({ where: { id: duelId } });
      if (duel?.status === 'COMPLETED') {
        const stored = parseStoredMatch(duel.quiz);
        return NextResponse.json({
          duelId: duel.id,
          replayed: true,
          challengerScore: duel.challengerScore,
          opponentScore: duel.opponentScore,
          challengerCorrect: totalCorrect(stored),
          winner: winnerLabel(duel.winnerId, duel.challengerId, duel.opponentId),
          winnerId: duel.winnerId,
          rounds: replayRounds(stored, duel.challengerId, duel.opponentId),
        });
      }
    }
    console.error('[duels/submit] failed:', error);
    return fail('Could not resolve the duel.', 500);
  }
}

// ---------------------------------------------------------------------------
// 3v3 path
// ---------------------------------------------------------------------------

interface DuelRow {
  id: string;
  challengerId: string;
  opponentId: string;
  winnerId: string | null;
}

async function resolveMatchDuel(
  duel: DuelRow,
  stored: { rounds: StoredRound[] },
  rawAnswers: unknown,
) {
  if (!Array.isArray(rawAnswers) || rawAnswers.length !== DECK_SIZE) {
    return fail(`answers must be an array of ${DECK_SIZE} per-round answer arrays.`, 400);
  }
  const rounds = stored.rounds;
  const parsedAnswers: number[][] = [];
  for (let i = 0; i < DECK_SIZE; i += 1) {
    const parsed = parseRoundAnswers(rawAnswers[i]);
    if (!parsed || parsed.length !== rounds[i]?.questions.length) {
      return fail(
        `Round ${i + 1} needs exactly ${rounds[i]?.questions.length ?? 0} answers (0, 1 or 2).`,
        400,
      );
    }
    parsedAnswers.push(parsed);
  }

  const cardIds = [
    ...new Set(rounds.flatMap((round) => [round.challengerCardId, round.opponentCardId])),
  ];
  const cards = await prisma.card.findMany({ where: { id: { in: cardIds } } });
  const byId = new Map(cards.map((card) => [card.id, card]));
  if (cardIds.some((id) => !byId.has(id))) {
    return fail('A duelling card no longer exists.', 410);
  }

  const roundInputs = rounds.map((round, i) => {
    const challenger = byId.get(round.challengerCardId);
    const opponent = byId.get(round.opponentCardId);
    if (!challenger || !opponent) throw new Error('unreachable: cards verified above');
    const answers = parsedAnswers[i];
    if (!answers) throw new Error('unreachable: answers verified above');
    return {
      cards: { challenger, opponent },
      resolution: resolveRound(round.questions, answers, challenger, opponent),
    };
  });

  const match = resolveMatch(
    roundInputs.map((entry) => ({
      challengerAtk: entry.cards.challenger.atk,
      challengerDef: entry.cards.challenger.def,
      challengerPower: computePower(
        entry.cards.challenger.atk,
        entry.cards.challenger.def,
        entry.cards.challenger.rarity,
      ),
      opponentAtk: entry.cards.opponent.atk,
      opponentDef: entry.cards.opponent.def,
      opponentPower: computePower(
        entry.cards.opponent.atk,
        entry.cards.opponent.def,
        entry.cards.opponent.rarity,
      ),
      challengerCorrect: entry.resolution.challengerCorrect,
      opponentCorrect: 0,
    })),
  );

  // Reward bounty scales with the rarest card on the losing team: toppling
  // a Legendary-led deck pays.
  const opponentRarities = rounds.map((round) => {
    const card = byId.get(round.opponentCardId);
    if (!card) throw new Error('unreachable: cards verified above');
    return card.rarity;
  });
  const rewards = matchRewards(match.winner, opponentRarities);

  const winnerUserId: string | null =
    match.winner === 'challenger'
      ? duel.challengerId
      : match.winner === 'opponent' && duel.opponentId !== BOT_ID
        ? duel.opponentId
        : null;

  const result = await prisma.$transaction(async (tx) => {
    await tx.duel.update({
      where: { id: duel.id, status: 'PENDING' },
      data: {
        status: 'COMPLETED',
        challengerScore: match.challengerScore,
        opponentScore: match.opponentScore,
        winnerId: winnerUserId,
        // Persist per-round results inside the envelope so replays can
        // recount the match without re-grading. Round-tripped through JSON:
        // the tuple type in QuizQuestion is not assignable to the Json
        // column input.
        quiz: JSON.parse(
          JSON.stringify({
            version: 2,
            rounds: rounds.map((round, i) => ({
              challengerCardId: round.challengerCardId,
              opponentCardId: round.opponentCardId,
              questions: round.questions,
              result: {
                challengerScore: roundInputs[i]?.resolution.challengerScore ?? 0,
                opponentScore: roundInputs[i]?.resolution.opponentScore ?? 0,
                challengerCorrect: roundInputs[i]?.resolution.challengerCorrect ?? 0,
              },
            })),
          }),
        ),
      },
    });

    // No guild points here: in this older duel the opponent's deck is fielded
    // for them and never answers, so a win would be nearly free. Guild points
    // come from live battles on /battle, where both players answer.
    const coins = await mintMatchRewards(tx, duel, match.winner, rewards);
    return coins;
  });

  const challengerCorrectTotal = roundInputs.reduce(
    (sum, entry) => sum + entry.resolution.challengerCorrect,
    0,
  );

  return NextResponse.json({
    duelId: duel.id,
    replayed: false,
    challengerScore: match.challengerScore,
    opponentScore: match.opponentScore,
    challengerCorrect: challengerCorrectTotal,
    winner: match.winner,
    winnerId: winnerUserId,
    rounds: roundInputs.map((entry) => ({
      challengerScore: entry.resolution.challengerScore,
      opponentScore: entry.resolution.opponentScore,
      challengerCorrect: entry.resolution.challengerCorrect,
      winner: entry.resolution.winner,
    })),
    rewards: {
      winnerCoins: rewards.winnerCoins,
      loserCoins: rewards.loserCoins,
      challengerGranted: result.challengerCoins,
      opponentGranted: result.opponentCoins,
    },
  });
}

/** Mint match coins with the legacy split: winner label decides each side. */
async function mintMatchRewards(
  tx: {
    user: {
      update: (args: {
        where: { id: string };
        data: { coins: { increment: number } };
      }) => Promise<unknown>;
    };
  },
  duel: DuelRow,
  winner: DuelWinner,
  rewards: { winnerCoins: number; loserCoins: number },
): Promise<{ challengerCoins: number; opponentCoins: number }> {
  // Coins follow the winner label, not the submitter: on a challenger win
  // they take winnerCoins, on a loss loserCoins, on a draw each side
  // takes the draw purse (minted - the opponent loses nothing).
  const challengerCoins =
    winner === 'challenger' || winner === 'draw' ? rewards.winnerCoins : rewards.loserCoins;
  await tx.user.update({
    where: { id: duel.challengerId },
    data: { coins: { increment: challengerCoins } },
  });

  let opponentCoins = 0;
  if (duel.opponentId !== BOT_ID) {
    opponentCoins = winner === 'opponent' ? rewards.winnerCoins : rewards.loserCoins;
    await tx.user.update({
      where: { id: duel.opponentId },
      data: { coins: { increment: opponentCoins } },
    });
  }
  return { challengerCoins, opponentCoins };
}

// ---------------------------------------------------------------------------
// Legacy single-round path (pre-3v3 duels still PENDING at deploy time)
// ---------------------------------------------------------------------------

async function resolveLegacyDuel(duel: DuelRow, rawAnswers: unknown) {
  const full = await prisma.duel.findUnique({ where: { id: duel.id } });
  if (!full) return fail('Duel not found.', 404);

  const questions = parseStoredQuiz(full.quiz);
  if (!questions || questions.length !== 3) {
    console.error('[duels/submit] corrupt quiz on duel:', duel.id);
    return fail('This duel is corrupted and cannot be resolved.', 500);
  }

  const answers = parseRoundAnswers(rawAnswers);
  if (!answers || answers.length !== 3) {
    return fail('answers must be an array of 3 option indices (0, 1 or 2).', 400);
  }

  const [challenger, opponent] = await Promise.all([
    prisma.card.findUnique({ where: { id: full.challengerCardId } }),
    prisma.card.findUnique({ where: { id: full.opponentCardId } }),
  ]);
  if (!challenger || !opponent) {
    return fail('A duelling card no longer exists.', 410);
  }

  const resolution = resolveRound(questions, answers, challenger, opponent);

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
    // No guild points here: in this older duel the opponent's deck is fielded
    // for them and never answers, so a win would be nearly free. Guild points
    // come from live battles on /battle, where both players answer.
    return mintMatchRewards(tx, duel, resolution.winner, rewards);
  });

  return NextResponse.json({
    duelId: duel.id,
    replayed: false,
    challengerScore: resolution.challengerScore,
    opponentScore: resolution.opponentScore,
    challengerCorrect: resolution.challengerCorrect,
    winner: resolution.winner,
    winnerId: winnerUserId,
    rounds: [
      {
        challengerScore: resolution.challengerScore,
        opponentScore: resolution.opponentScore,
        challengerCorrect: resolution.challengerCorrect,
        winner: resolution.winner,
      },
    ],
    rewards: {
      winnerCoins: rewards.winnerCoins,
      loserCoins: rewards.loserCoins,
      challengerGranted: result.challengerCoins,
      opponentGranted: result.opponentCoins,
    },
  });
}

// ---------------------------------------------------------------------------
// Replay helpers
// ---------------------------------------------------------------------------

/** Sum of stored per-round correct counts (null when unknown, e.g. legacy). */
function totalCorrect(stored: { rounds: StoredRound[] } | null): number | undefined {
  if (!stored) return undefined;
  let total = 0;
  for (const round of stored.rounds) {
    if (!round.result) return undefined;
    total += round.result.challengerCorrect;
  }
  return total;
}

function replayRounds(
  stored: { rounds: StoredRound[] } | null,
  challengerId: string,
  opponentId: string,
) {
  if (!stored) return [];
  return stored.rounds.map((round) => ({
    challengerScore: round.result?.challengerScore ?? 0,
    opponentScore: round.result?.opponentScore ?? 0,
    challengerCorrect: round.result?.challengerCorrect ?? null,
    winner: winnerLabel(
      round.result
        ? round.result.challengerScore > round.result.opponentScore
          ? challengerId
          : round.result.opponentScore > round.result.challengerScore
            ? opponentId
            : null
        : null,
      challengerId,
      opponentId,
    ) as DuelWinner,
  }));
}
