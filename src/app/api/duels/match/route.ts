/**
 * app/api/duels/match/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/duels/match` — open a duel: draw the opponent's card, issue the
 * quiz, create the PENDING ledger row.
 *
 * Body:
 *   { "challengerUserCardId": "...", "opponent": { "type": "bot" } }
 *   { "challengerUserCardId": "...", "opponent": { "type": "player", "userId": "..." } }
 *
 * Defences, in the purchase route's spirit:
 *
 *   1. Authentication before any database work.
 *   2. The challenger's card must be a UserCard they own — a Card id alone
 *      proves nothing, so the body carries the copy id and the route resolves
 *      it to a catalogue id for storage.
 *   3. The daily allowance is consumed by one atomic `UPDATE ... RETURNING`
 *      (`consumeDuelAllowance`), so concurrent matches cannot overshoot the
 *      3 / 20 cap.
 *   4. Bot cards are drawn server-side; PvP opponents are auto-fielded with
 *      their strongest owned card (disclosed, no stakes taken from them).
 *   5. Quiz answers never leave the server: the response carries questions
 *      only, the key stays in `Duel.quiz`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { generateQuiz, publicQuiz, BOT_ID, type DuelCard } from '@/lib/duels';
import { TIER_LIMITS, isProTier } from '@/lib/pro';
import { RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { consumeDuelAllowance, draftBotCard, draftChampionCard } from '@/lib/server/duels';

export const runtime = 'nodejs';
/** Never cache: this endpoint consumes daily allowance. */
export const dynamic = 'force-dynamic';

interface MatchBody {
  challengerUserCardId?: unknown;
  challengerCardId?: unknown;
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

function toDuelCard(view: CardView): DuelCard {
  return {
    displayTitle: view.displayTitle,
    atk: view.atk,
    def: view.def,
    rarity: view.rarity,
    pageviews: view.pageviews,
  };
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

  const challengerRef =
    typeof body.challengerUserCardId === 'string' ? body.challengerUserCardId : '';
  const challengerCardRef = typeof body.challengerCardId === 'string' ? body.challengerCardId : '';
  const opponent = parseOpponent(body.opponent);
  if (!challengerRef && !challengerCardRef) {
    return fail('challengerUserCardId or challengerCardId is required.', 400);
  }
  if (!opponent) {
    return fail(
      'opponent must be { "type": "bot" } or { "type": "player", "userId": "..." }.',
      400,
    );
  }

  try {
    // 2. Ownership proof + tier read (single round trip).
    //
    // Either a copy id (direct proof) or a catalogue id resolved through the
    // owned copy — the (userId, cardId) unique constraint makes the lookup
    // unambiguous. The collection endpoint only exposes catalogue ids, so
    // both forms must work.
    const [copy, user] = await Promise.all([
      challengerRef
        ? prisma.userCard.findUnique({
            where: { id: challengerRef },
            include: { card: true },
          })
        : prisma.userCard.findFirst({
            where: { userId, cardId: challengerCardRef },
            include: { card: true },
          }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { subscriptionTier: true, subscriptionExpiresAt: true },
      }),
    ]);
    if (!copy || copy.userId !== userId) {
      return fail('You can only duel with cards you own.', 403);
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

    const challengerView = toCardView(copy.card);

    // 4. Field the opponent's card.
    let opponentId = BOT_ID;
    let opponentView: CardView;
    if (opponent.type === 'bot') {
      const bot = await draftBotCard(copy.card.id);
      if (!bot) {
        return fail('The card catalogue is empty. Run `npm run db:seed` first.', 503);
      }
      opponentView = toCardView({ ...bot, customImageUrl: null });
    } else {
      if (opponent.userId === userId) return fail('You cannot duel yourself.', 400);
      const rival = await prisma.user.findUnique({
        where: { id: opponent.userId },
        select: { id: true, username: true },
      });
      if (!rival) return fail('Opponent not found.', 404);
      const champion = await draftChampionCard(rival.id);
      if (!champion) {
        return fail(
          `${rival.username} owns no cards yet. Challenge someone with a collection.`,
          409,
        );
      }
      opponentId = rival.id;
      opponentView = toCardView({ ...champion, customImageUrl: null });
    }

    // 5. Issue the quiz (answers stay server-side) and ledger the duel.
    const quiz = generateQuiz(toDuelCard(challengerView), toDuelCard(opponentView), Math.random);
    const duel = await prisma.duel.create({
      data: {
        challengerId: userId,
        opponentId,
        challengerCardId: copy.card.id,
        opponentCardId: opponentView.id,
        status: 'PENDING',
        // Round-trip through JSON: the tuple type in QuizQuestion is not
        // assignable to the Json column input, and this also guarantees only
        // serializable data is stored.
        quiz: JSON.parse(JSON.stringify(quiz)),
      },
      select: { id: true, createdAt: true },
    });

    return NextResponse.json(
      {
        duelId: duel.id,
        challenger: challengerView,
        opponent: opponentView,
        isBot: opponentId === BOT_ID,
        quiz: publicQuiz(quiz),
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
