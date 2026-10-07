/**
 * app/api/duels/match/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/duels/match` — open a 3v3 duel: draw the opponent's deck, issue
 * per-round rarity-scaled quizzes, create the PENDING ledger row.
 *
 * Body:
 *   { "challengerCardIds": ["…", "…", "…"], "opponent": { "type": "bot" } }
 *   { "challengerCardIds": ["…", "…", "…"], "opponent": { "type": "player", "userId": "…" } }
 *
 * Each entry is a UserCard copy id (or a catalogue Card id resolved through
 * the owned copy). Three unique owned cards, nothing else.
 *
 * Defences, in the purchase route's spirit:
 *
 *   1. Authentication before any database work.
 *   2. Every deck slot must resolve to a UserCard the caller owns, and the
 *      three slots must be three distinct articles.
 *   3. The daily allowance is consumed by one atomic `UPDATE ... RETURNING`
 *      (`consumeDuelAllowance`), so concurrent matches cannot overshoot the
 *      3 / 20 cap.
 *   4. Bot decks are drawn server-side; PvP opponents are auto-fielded with
 *      their three strongest owned cards (disclosed, no stakes taken).
 *   5. Quiz answers never leave the server: the response carries questions
 *      only, the key stays in `Duel.quiz` inside a versioned envelope.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import {
  DECK_SIZE,
  generateRoundQuiz,
  publicQuiz,
  validateDeck,
  BOT_ID,
  type QuizCard,
} from '@/lib/duels';
import { TIER_LIMITS, isProTier } from '@/lib/pro';
import { RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { consumeDuelAllowance, draftBotDeck, draftChampionDeck } from '@/lib/server/duels';

export const runtime = 'nodejs';
/** Never cache: this endpoint consumes daily allowance. */
export const dynamic = 'force-dynamic';

interface MatchBody {
  challengerCardIds?: unknown;
  opponent?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

function parseOpponent(
  value: unknown,
): { type: 'bot' } | { type: 'player'; userId: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.type === 'bot') return { type: 'bot' };
  if (record.type === 'player' && typeof record.userId === 'string' && record.userId.length > 0) {
    return { type: 'player', userId: record.userId };
  }
  return null;
}

interface CardView {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  categories: string[];
  atk: number;
  def: number;
  rarity: RarityTier;
  rarityLabel: string;
  imageUrl: string | null;
  pageviews: number;
}

function toCardView(card: {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  categories: string[];
  atk: number;
  def: number;
  rarity: RarityTier;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageviews: number;
}): CardView {
  return {
    id: card.id,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    categories: card.categories,
    atk: card.atk,
    def: card.def,
    rarity: card.rarity,
    rarityLabel: RARITY_LABELS[card.rarity],
    imageUrl: resolveCardImage({
      wikiTitle: card.wikiTitle,
      customImageUrl: card.customImageUrl,
      imageUrl: card.imageUrl,
    }).url,
    pageviews: card.pageviews,
  };
}

function toQuizCard(view: CardView): QuizCard {
  return {
    displayTitle: view.displayTitle,
    atk: view.atk,
    def: view.def,
    rarity: view.rarity,
    pageviews: view.pageviews,
    snippet: view.snippet,
    categories: view.categories,
  };
}

/**
 * Resolve one deck reference to an owned copy: a UserCard id proves
 * ownership directly, a catalogue Card id resolves through the owned copy
 * (the (userId, cardId) unique constraint keeps it unambiguous).
 */
async function resolveOwnedCopy(userId: string, ref: string) {
  const byCopy = await prisma.userCard.findUnique({
    where: { id: ref },
    include: { card: true },
  });
  if (byCopy) return byCopy;
  return prisma.userCard.findFirst({
    where: { userId, cardId: ref },
    include: { card: true },
  });
}

export async function POST(request: Request) {
  // 1. Authentication, before any database work.
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to duel.', 401);
  }

  let body: MatchBody;
  try {
    body = (await request.json()) as MatchBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const deck = validateDeck(body.challengerCardIds);
  if (!deck.ok) {
    return fail(
      deck.reason === 'DECK_DUPLICATES'
        ? 'Your deck must hold 3 different cards.'
        : `challengerCardIds must be an array of exactly ${DECK_SIZE} card ids.`,
      400,
    );
  }
  const opponent = parseOpponent(body.opponent);
  if (!opponent) {
    return fail(
      'opponent must be { "type": "bot" } or { "type": "player", "userId": "..." }.',
      400,
    );
  }

  try {
    // 2. Ownership proof for all three slots + tier read.
    const [copies, user] = await Promise.all([
      Promise.all(deck.ids.map((ref) => resolveOwnedCopy(userId, ref))),
      prisma.user.findUnique({
        where: { id: userId },
        select: { subscriptionTier: true, subscriptionExpiresAt: true },
      }),
    ]);
    const owned = copies.filter(
      (copy): copy is NonNullable<typeof copy> => copy !== null && copy.userId === userId,
    );
    if (owned.length !== DECK_SIZE) {
      return fail('You can only duel with cards you own.', 403);
    }
    const articleIds = new Set(owned.map((copy) => copy.card.id));
    if (articleIds.size !== DECK_SIZE) {
      return fail('Your deck must hold 3 different cards.', 409, { code: 'DECK_DUPLICATES' });
    }
    if (!user) return fail('Account no longer exists.', 401);

    const pro = isProTier(user.subscriptionTier, user.subscriptionExpiresAt);
    const limit = pro ? TIER_LIMITS.PRO.dailyDuels : TIER_LIMITS.FREE.dailyDuels;

    // 3. Atomic allowance consumption — the gate nothing can bypass.
    const allowance = await consumeDuelAllowance(userId, limit);
    if (!allowance.allowed) {
      return fail(
        `Daily duel allowance used (${allowance.used}/${allowance.limit}). Resets at midnight UTC.`,
        429,
        {
          code: 'DUEL_LIMIT',
          used: allowance.used,
          limit: allowance.limit,
          resetsAt: allowance.resetsAt.toISOString(),
          upgradeUrl: pro ? undefined : '/pro',
        },
      );
    }

    const challengerViews = owned.map((copy) => toCardView(copy.card));

    // 4. Field the opponent's deck.
    let opponentId = BOT_ID;
    let opponentViews: CardView[];
    if (opponent.type === 'bot') {
      const deck = await draftBotDeck([...articleIds]);
      if (deck.length < DECK_SIZE) {
        return fail(
          'The card catalogue is too small for a 3v3 duel. Run `npm run db:seed` first.',
          503,
        );
      }
      opponentViews = deck.slice(0, DECK_SIZE).map((card) => toCardView(card));
    } else {
      if (opponent.userId === userId) return fail('You cannot duel yourself.', 400);
      const rival = await prisma.user.findUnique({
        where: { id: opponent.userId },
        select: { id: true, username: true },
      });
      if (!rival) return fail('Opponent not found.', 404);
      const champions = await draftChampionDeck(rival.id);
      if (champions.length < DECK_SIZE) {
        return fail(
          `${rival.username} needs at least ${DECK_SIZE} cards for a 3v3 duel. Challenge someone with a fuller binder.`,
          409,
        );
      }
      opponentId = rival.id;
      opponentViews = champions.slice(0, DECK_SIZE).map((card) => toCardView(card));
    }

    // 5. Issue per-round rarity-scaled quizzes (answers stay server-side)
    // and ledger the duel. The quiz column carries a versioned envelope:
    // round pairings plus each round's keyed questions.
    const rounds = challengerViews.map((challenger, index) => {
      const rival = opponentViews[index];
      if (!rival) throw new Error('unreachable: decks are exactly DECK_SIZE');
      const questions = generateRoundQuiz(toQuizCard(challenger), toQuizCard(rival), Math.random);
      return {
        challengerCardId: challenger.id,
        opponentCardId: rival.id,
        questions,
      };
    });

    const duel = await prisma.duel.create({
      data: {
        challengerId: userId,
        opponentId,
        challengerCardId: rounds[0]?.challengerCardId ?? '',
        opponentCardId: rounds[0]?.opponentCardId ?? '',
        status: 'PENDING',
        // Round-trip through JSON: the tuple type in QuizQuestion is not
        // assignable to the Json column input, and this also guarantees only
        // serializable data is stored.
        quiz: JSON.parse(JSON.stringify({ version: 2, rounds })) as unknown as object,
      },
      select: { id: true, createdAt: true },
    });

    return NextResponse.json(
      {
        duelId: duel.id,
        rounds: rounds.map((round, index) => ({
          challenger: challengerViews[index],
          opponent: opponentViews[index],
          questionCount: round.questions.length,
          quiz: publicQuiz(round.questions),
        })),
        isBot: opponentId === BOT_ID,
        allowance: {
          used: allowance.used,
          limit: allowance.limit,
          resetsAt: allowance.resetsAt.toISOString(),
        },
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[duels/match] failed:', error);
    return fail('Could not start the duel.', 500);
  }
}
