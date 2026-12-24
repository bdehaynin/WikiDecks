/**
 * lib/server/battles.ts
 * ---------------------------------------------------------------------------
 * Tactical 1v1 duels and multiplayer group battles: database transactions.
 *
 * Every function owns exactly one Prisma transaction. Quiz keys live on the
 * row (`currentQuiz`) so answers grade against stored state, never client
 * claims - the same trust model as the bot-duel engine. Coin rewards are
 * minted at resolution, never transferred, so losers lose nothing but the
 * match.
 *
 * ## Allowance
 *
 * Battle caps (3 FREE / 20 PRO daily) run through `consumeDuelAllowance`
 * like bot duels: the challenger/host pays on create, the opponent/joiner
 * on accept/join. The `limit` arrives as a parameter so routes - which own
 * tier resolution - stay the authority on entitlements.
 */

import { recordGuildActivity } from '@/lib/server/guild-activity';
import 'server-only';
import { randomUUID } from 'node:crypto';

import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
import { limitsForUser, TIER_LIMITS } from '../pro';
import { BATTLE_PARTICIPATION_POINTS, BATTLE_VICTORY_POINTS } from '../guilds';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import {
  applyTacticalDamage,
  battleRoundPoints,
  evaluateTacticalEnd,
  generateBattleQuiz,
  gradeBattleQuiz,
  makeRoomCode,
  placementPayout,
  publicBattleQuiz,
  ROOM_MAX_PLAYERS,
  tacticalQuestionsForRarity,
  tacticalRewards,
  tacticalStartingHp,
  tacticalDamage,
  type BattleQuizCard,
  type BattleQuizQuestion,
  type PublicBattleQuestion,
  type TacticalWinner,
} from '../battles';
import { validateDeck } from '../duels';
import { consumeDuelAllowance } from './duels';
import {
  hasBattleLockedCopy,
  isRoomIdle,
  isTacticalDuelIdle,
  lockUserCardRows,
} from './battle-copy-lock';
import { loadTriviaQuizzes, markTriviaSeen, withTrivia } from './trivia';
import { requestTriviaFor } from './trivia-on-demand';
import {
  parseBattleCardSnapshots,
  snapshotBattleCard,
  type BattleCardSnapshot,
  type BattleCardSnapshotCard,
} from './battle-card-snapshots';

// ---------------------------------------------------------------------------
// Shared quiz cache (per-process, TTL)
// ---------------------------------------------------------------------------

const QUIZ_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedQuiz {
  quiz: BattleQuizQuestion[];
  expiresAt: number;
}

const quizCache = new Map<string, CachedQuiz>();

/**
 * Quiz for one turn of a card, shared by the questions endpoint and both
 * engines. Pre-generated trivia comes first and is picked fresh every call
 * (unseen by `viewerId` first, when given), so a card plays differently
 * each time. Only the built fallback quiz is cached: it is derived from the
 * article text, and building it is the expensive part. TTL-bound and
 * per-process - worst case a restart re-rolls the fallback, never a grade.
 */
export async function getCachedQuiz(
  card: BattleQuizCard & { id: string },
  count: number,
  random: () => number = Math.random,
  viewerId?: string | null,
  options: { requestTrivia?: boolean; tx?: Prisma.TransactionClient } = {},
): Promise<BattleQuizQuestion[]> {
  const trivia = (await loadTriviaQuizzes([card.id], count, random, viewerId, options.tx)).get(
    card.id,
  );
  if ((trivia?.length ?? 0) >= count) return withTrivia(trivia, [], count);
  // Not enough trivia yet: top the pool up for next time; this quiz mixes in
  // the built fallback. Callers that only warm the cache (a card just minted
  // by a pack or a search) opt out, so trivia is paid for only once a card is
  // actually played.
  if (options.requestTrivia !== false) requestTriviaFor([card.id]);

  const key = `${card.id}:${count}`;
  const cached = quizCache.get(key);
  let built = cached && cached.expiresAt > Date.now() ? cached.quiz : null;
  if (!built) {
    built = generateBattleQuiz(card, count, random);
    quizCache.set(key, { quiz: built, expiresAt: Date.now() + QUIZ_CACHE_TTL_MS });
    if (quizCache.size > 500) {
      const oldest = [...quizCache.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0];
      if (oldest) quizCache.delete(oldest[0]);
    }
  }
  return withTrivia(trivia, built, count);
}

/** Test seam: clear the quiz cache. */
export function clearQuizCache(): void {
  quizCache.clear();
}

// ---------------------------------------------------------------------------
// Card loading
// ---------------------------------------------------------------------------

interface BattleCopy {
  id: string;
  userId: string;
  inAuction: boolean;
  card: BattleCardSnapshotCard;
}

type BattleTx = Pick<
  typeof prisma,
  | 'user'
  | 'userCard'
  | 'card'
  | 'tacticalDuel'
  | 'battleRoom'
  | 'roomMember'
  | 'roomInvite'
  | 'battleAnswer'
>;

async function loadCopy(tx: BattleTx, userCardId: string): Promise<BattleCopy | null> {
  return (await tx.userCard.findUnique({
    where: { id: userCardId },
    select: {
      id: true,
      userId: true,
      inAuction: true,
      card: {
        select: {
          id: true,
          wikiTitle: true,
          displayTitle: true,
          snippet: true,
          imageUrl: true,
          customImageUrl: true,
          rarity: true,
          atk: true,
          def: true,
          pageviews: true,
          categories: true,
        },
      },
    },
  })) as BattleCopy | null;
}

function toQuizCard(copy: BattleCopy): BattleQuizCard & { id: string } {
  return {
    id: copy.card.id,
    displayTitle: copy.card.displayTitle,
    atk: copy.card.atk,
    def: copy.card.def,
    pageviews: copy.card.pageviews,
    snippet: copy.card.snippet,
    categories: copy.card.categories,
    rarity: copy.card.rarity,
  };
}

export interface BattleCardFace {
  userCardId: string;
  cardId: string;
  displayTitle: string;
  imageUrl: string | null;
  rarity: RarityTier;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
}

function toFace(copy: BattleCopy): BattleCardFace {
  const art = resolveCardImage({
    wikiTitle: copy.card.wikiTitle,
    customImageUrl: copy.card.customImageUrl,
    imageUrl: copy.card.imageUrl,
  });
  return {
    userCardId: copy.id,
    cardId: copy.card.id,
    displayTitle: copy.card.displayTitle,
    imageUrl: art.url,
    rarity: copy.card.rarity,
    rarityLabel: RARITY_LABELS[copy.card.rarity],
    atk: copy.card.atk,
    def: copy.card.def,
    power: computePower(copy.card.atk, copy.card.def, copy.card.rarity),
  };
}

function toCopyFromSnapshot(
  snapshot: BattleCardSnapshot,
  ownership?: Pick<BattleCopy, 'userId' | 'inAuction'>,
): BattleCopy {
  return {
    id: snapshot.userCardId,
    userId: ownership?.userId ?? '',
    inAuction: ownership?.inAuction ?? false,
    card: snapshot.card,
  };
}

function toSnapshotJson(snapshots: readonly BattleCardSnapshot[]): object {
  return JSON.parse(JSON.stringify(snapshots)) as object;
}

/** Daily battle allowance cap for a user (FREE 3 / PRO 20). */
export async function battleLimitFor(userId: string): Promise<number> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { subscriptionTier: true, subscriptionExpiresAt: true },
  });
  if (!user) return TIER_LIMITS.FREE.dailyDuels;
  return limitsForUser(user).dailyDuels;
}

// ---------------------------------------------------------------------------
// Tactical duels
// ---------------------------------------------------------------------------

export const TACTICAL_STATUS = {
  CHALLENGED: 'CHALLENGED',
  ACTIVE: 'ACTIVE',
  COMPLETED: 'COMPLETED',
  DECLINED: 'DECLINED',
  CANCELLED: 'CANCELLED',
} as const;

export type CreateChallengeResult =
  | { kind: 'ok'; duelId: string }
  | { kind: 'self_challenge' }
  | { kind: 'opponent_not_found' }
  | { kind: 'bad_deck' }
  | { kind: 'not_owned' }
  | { kind: 'locked' }
  | { kind: 'allowance_exhausted'; used: number; limit: number };

export async function createChallenge(
  challengerId: string,
  opponentId: string,
  deckIds: unknown,
  limit: number,
): Promise<CreateChallengeResult> {
  if (challengerId === opponentId) return { kind: 'self_challenge' } as const;
  const deck = validateDeck(deckIds);
  if (!deck.ok) return { kind: 'bad_deck' } as const;

  const opponent = await prisma.user.findUnique({
    where: { id: opponentId },
    select: { id: true },
  });
  if (!opponent) return { kind: 'opponent_not_found' } as const;

  return prisma.$transaction(async (tx) => {
    await lockUserCardRows(tx, deck.ids);
    if (await hasBattleLockedCopy(tx, deck.ids)) return { kind: 'locked' } as const;
    const copies = await tx.userCard.findMany({
      where: { id: { in: deck.ids } },
      select: { id: true, userId: true, inAuction: true },
    });
    const byId = new Map(copies.map((copy) => [copy.id, copy]));
    for (const id of deck.ids) {
      const copy = byId.get(id);
      if (!copy || copy.userId !== challengerId) return { kind: 'not_owned' } as const;
      if (copy.inAuction) return { kind: 'locked' } as const;
    }
    const live = await tx.auction.findFirst({
      where: { userCardId: { in: deck.ids }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (live) return { kind: 'locked' } as const;

    const allowance = await consumeDuelAllowance(challengerId, limit, tx);
    if (!allowance.allowed) {
      return { kind: 'allowance_exhausted', used: allowance.used, limit: allowance.limit } as const;
    }

    const duel = await tx.tacticalDuel.create({
      data: {
        challengerId,
        opponentId,
        status: TACTICAL_STATUS.CHALLENGED,
        challengerDeck: deck.ids,
      },
      select: { id: true },
    });
    return { kind: 'ok', duelId: duel.id } as const;
  });
}

export type AcceptChallengeResult =
  | {
      kind: 'ok';
      duelId: string;
      challengerHp: number;
      opponentHp: number;
      turnUserId: string;
    }
  | { kind: 'not_found' }
  | { kind: 'not_opponent' }
  | { kind: 'not_challenged' }
  | { kind: 'bad_deck' }
  | { kind: 'not_owned' }
  | { kind: 'locked' }
  | { kind: 'allowance_exhausted'; used: number; limit: number };

export async function acceptChallenge(
  opponentId: string,
  duelId: string,
  deckIds: unknown,
  limit: number,
): Promise<AcceptChallengeResult> {
  const deck = validateDeck(deckIds);
  if (!deck.ok) return { kind: 'bad_deck' } as const;

  return prisma.$transaction(async (tx) => {
    // Serialize state transitions for this match before reading its status.
    await tx.$queryRaw`SELECT "id" FROM "tactical_duels" WHERE "id" = ${duelId} FOR UPDATE`;
    const duel = await tx.tacticalDuel.findUnique({
      where: { id: duelId },
      select: {
        id: true,
        challengerId: true,
        opponentId: true,
        status: true,
        challengerDeck: true,
      },
    });
    if (!duel) return { kind: 'not_found' } as const;
    if (duel.opponentId !== opponentId) return { kind: 'not_opponent' } as const;
    if (duel.status !== TACTICAL_STATUS.CHALLENGED) return { kind: 'not_challenged' } as const;

    const fieldedCopyIds = [...duel.challengerDeck, ...deck.ids];
    await lockUserCardRows(tx, fieldedCopyIds);
    if (await hasBattleLockedCopy(tx, fieldedCopyIds)) return { kind: 'locked' } as const;

    const copies = await tx.userCard.findMany({
      where: { id: { in: fieldedCopyIds } },
      select: {
        id: true,
        userId: true,
        inAuction: true,
        card: {
          select: {
            id: true,
            wikiTitle: true,
            displayTitle: true,
            snippet: true,
            imageUrl: true,
            customImageUrl: true,
            rarity: true,
            atk: true,
            def: true,
            pageviews: true,
            categories: true,
          },
        },
      },
    });
    if (copies.length !== fieldedCopyIds.length) return { kind: 'locked' } as const;
    const byId = new Map(copies.map((copy) => [copy.id, copy]));
    const challengerCopies = duel.challengerDeck.map((id) => byId.get(id));
    if (
      challengerCopies.some((copy) => !copy || copy.userId !== duel.challengerId || copy.inAuction)
    ) {
      return { kind: 'locked' } as const;
    }
    const opponentCopies = deck.ids.map((id) => byId.get(id));
    for (const id of deck.ids) {
      const copy = byId.get(id);
      if (!copy || copy.userId !== opponentId) return { kind: 'not_owned' } as const;
      if (copy.inAuction) return { kind: 'locked' } as const;
    }
    const live = await tx.auction.findFirst({
      where: { userCardId: { in: [...deck.ids, ...duel.challengerDeck] }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (live) return { kind: 'locked' } as const;

    const allowance = await consumeDuelAllowance(opponentId, limit, tx);
    if (!allowance.allowed) {
      return { kind: 'allowance_exhausted', used: allowance.used, limit: allowance.limit } as const;
    }

    const challengerHp = tacticalStartingHp(challengerCopies.map((copy) => copy!.card.def));
    const opponentHp = tacticalStartingHp(opponentCopies.map((copy) => copy!.card.def));
    const challengerCards = duel.challengerDeck.map((id) => {
      const copy = byId.get(id)!;
      return snapshotBattleCard(id, copy.card);
    });
    const opponentCards = deck.ids.map((id) => {
      const copy = byId.get(id)!;
      return snapshotBattleCard(id, copy.card);
    });

    // The accepter strikes first.
    await tx.tacticalDuel.update({
      where: { id: duelId },
      data: {
        status: TACTICAL_STATUS.ACTIVE,
        opponentDeck: deck.ids,
        challengerCards: toSnapshotJson(challengerCards),
        opponentCards: toSnapshotJson(opponentCards),
        challengerHp,
        opponentHp,
        challengerMaxHp: challengerHp,
        opponentMaxHp: opponentHp,
        turnUserId: opponentId,
      },
    });
    return { kind: 'ok', duelId, challengerHp, opponentHp, turnUserId: opponentId } as const;
  });
}

export type DeclineResult =
  | { kind: 'ok'; duelId: string }
  | { kind: 'not_found' }
  | { kind: 'not_opponent' }
  | { kind: 'not_challenged' };

export async function declineChallenge(opponentId: string, duelId: string): Promise<DeclineResult> {
  const duel = await prisma.tacticalDuel.findUnique({
    where: { id: duelId },
    select: { id: true, opponentId: true, status: true },
  });
  if (!duel) return { kind: 'not_found' };
  if (duel.opponentId !== opponentId) return { kind: 'not_opponent' };
  if (duel.status !== TACTICAL_STATUS.CHALLENGED) return { kind: 'not_challenged' };
  const changed = await prisma.tacticalDuel.updateMany({
    where: { id: duelId, status: TACTICAL_STATUS.CHALLENGED },
    data: { status: TACTICAL_STATUS.DECLINED, resolvedAt: new Date() },
  });
  if (changed.count === 0) return { kind: 'not_challenged' };
  return { kind: 'ok', duelId };
}

export type CancelChallengeResult =
  | { kind: 'ok'; duelId: string }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'not_challenged' };

export async function cancelChallenge(
  challengerId: string,
  duelId: string,
): Promise<CancelChallengeResult> {
  const duel = await prisma.tacticalDuel.findUnique({
    where: { id: duelId },
    select: { id: true, challengerId: true, status: true },
  });
  if (!duel) return { kind: 'not_found' };
  if (duel.challengerId !== challengerId) return { kind: 'forbidden' };
  if (duel.status !== TACTICAL_STATUS.CHALLENGED) return { kind: 'not_challenged' };
  const changed = await prisma.tacticalDuel.updateMany({
    where: { id: duelId, status: TACTICAL_STATUS.CHALLENGED },
    data: { status: TACTICAL_STATUS.CANCELLED, resolvedAt: new Date() },
  });
  if (changed.count === 0) return { kind: 'not_challenged' };
  return { kind: 'ok', duelId };
}

export interface OpenTurn {
  attackUserCardId: string;
  attackCard: BattleCardFace;
  defenderHp: number;
  questions: PublicBattleQuestion[];
  questionCount: number;
}

export type PlayTurnResult =
  | { kind: 'ok'; duelId: string; turn: OpenTurn }
  | { kind: 'not_found' }
  | { kind: 'not_active' }
  | { kind: 'forbidden' }
  | { kind: 'not_your_turn' }
  | { kind: 'not_in_deck' }
  | { kind: 'already_used' }
  | { kind: 'turn_open' };

/**
 * The player who owes the next action in an ACTIVE duel: the defender while
 * an attack waits for answers, otherwise whoever holds the turn.
 */
function tacticalAbsentee(duel: {
  challengerId: string;
  opponentId: string;
  turnUserId: string | null;
  currentAttack: unknown;
}): string | null {
  const attack = duel.currentAttack as { byUserId?: string } | null;
  if (attack && typeof attack.byUserId === 'string') {
    return attack.byUserId === duel.challengerId ? duel.opponentId : duel.challengerId;
  }
  return duel.turnUserId;
}

/**
 * Close an abandoned duel inside a transaction that already holds its row
 * lock. The absent player forfeits: the other player is recorded as the
 * winner. When nobody has played a card yet, or the duel never got a playable
 * start (no turn holder, an empty deck), nobody is to blame and it ends as a
 * draw instead. Either way an abandoned duel pays no WikiCoins and no guild
 * points, so walking away can never be used to farm rewards. Completing the
 * duel releases every fielded copy.
 */
async function settleIdleForfeit(
  tx: Prisma.TransactionClient,
  duel: {
    id: string;
    challengerId: string;
    opponentId: string;
    turnUserId: string | null;
    currentAttack: unknown;
    usedCards: string[];
    challengerDeck: string[];
    opponentDeck: string[];
  },
  now: Date,
): Promise<void> {
  const winnerId = tacticalIdleWinner(duel);
  await tx.tacticalDuel.update({
    where: { id: duel.id },
    data: {
      status: TACTICAL_STATUS.COMPLETED,
      winnerId,
      currentQuiz: Prisma.DbNull,
      currentAttack: Prisma.DbNull,
      resolvedAt: now,
    },
  });
}

/**
 * Who wins a duel that was abandoned: the player who was not holding it up,
 * or nobody (a draw) when no card was ever played or the duel could not
 * properly start.
 */
export function tacticalIdleWinner(duel: {
  challengerId: string;
  opponentId: string;
  turnUserId: string | null;
  currentAttack: unknown;
  usedCards: string[];
  challengerDeck: string[];
  opponentDeck: string[];
}): string | null {
  const attack = duel.currentAttack as { byUserId?: unknown } | null;
  const attackPending = !!attack && typeof attack.byUserId === 'string';
  const nothingPlayed = duel.usedCards.length === 0 && !attackPending;
  const brokenStart = duel.challengerDeck.length === 0 || duel.opponentDeck.length === 0;
  if (nothingPlayed || brokenStart) return null;
  const absentee = tacticalAbsentee(duel);
  return absentee === duel.challengerId
    ? duel.opponentId
    : absentee === duel.opponentId
      ? duel.challengerId
      : null;
}

/**
 * A finished duel that did not reach a normal end (a player out of HP, or
 * both sides having played every card) was closed for inactivity.
 */
export function tacticalDuelWasAbandoned(duel: {
  status: string;
  challengerHp: number;
  opponentHp: number;
  usedCards: string[];
  challengerDeck: string[];
  opponentDeck: string[];
}): boolean {
  if (duel.status !== TACTICAL_STATUS.COMPLETED) return false;
  if (duel.usedCards.length === 0) return true;
  if (duel.challengerHp <= 0 || duel.opponentHp <= 0) return false;
  const challengerUsed = duel.usedCards.filter((id) => duel.challengerDeck.includes(id)).length;
  const opponentUsed = duel.usedCards.filter((id) => duel.opponentDeck.includes(id)).length;
  return !(challengerUsed >= 3 && opponentUsed >= 3);
}

/**
 * Forfeit one ACTIVE duel that has gone a full day without a move. Safe to
 * call from any reader: the row lock and the re-check make a concurrent move
 * or a second forfeit a no-op. Returns true when this call closed the duel.
 */
export async function forfeitIdleTacticalDuel(duelId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "tactical_duels" WHERE "id" = ${duelId} FOR UPDATE`;
    const duel = await tx.tacticalDuel.findUnique({
      where: { id: duelId },
      select: {
        id: true,
        status: true,
        challengerId: true,
        opponentId: true,
        turnUserId: true,
        currentAttack: true,
        usedCards: true,
        challengerDeck: true,
        opponentDeck: true,
        updatedAt: true,
      },
    });
    const now = new Date();
    if (!duel || duel.status !== TACTICAL_STATUS.ACTIVE) return false;
    if (!isTacticalDuelIdle(duel.updatedAt, now.getTime())) return false;
    await settleIdleForfeit(tx, duel, now);
    return true;
  });
}

export async function playTurn(
  userId: string,
  duelId: string,
  userCardId: string,
): Promise<PlayTurnResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "tactical_duels" WHERE "id" = ${duelId} FOR UPDATE`;
    const duel = await tx.tacticalDuel.findUnique({
      where: { id: duelId },
      select: {
        id: true,
        challengerId: true,
        opponentId: true,
        status: true,
        challengerDeck: true,
        opponentDeck: true,
        challengerCards: true,
        opponentCards: true,
        challengerHp: true,
        opponentHp: true,
        turnUserId: true,
        usedCards: true,
        currentQuiz: true,
        currentAttack: true,
        updatedAt: true,
      },
    });
    if (!duel) return { kind: 'not_found' } as const;
    if (duel.status !== TACTICAL_STATUS.ACTIVE) return { kind: 'not_active' } as const;
    if (userId !== duel.challengerId && userId !== duel.opponentId) {
      return { kind: 'forbidden' } as const;
    }
    if (isTacticalDuelIdle(duel.updatedAt)) {
      await settleIdleForfeit(tx, duel, new Date());
      return { kind: 'not_active' } as const;
    }
    if (duel.turnUserId !== userId) return { kind: 'not_your_turn' } as const;
    if (duel.currentQuiz) return { kind: 'turn_open' } as const;

    const deck = userId === duel.challengerId ? duel.challengerDeck : duel.opponentDeck;
    if (!deck.includes(userCardId)) return { kind: 'not_in_deck' } as const;
    if (duel.usedCards.includes(userCardId)) return { kind: 'already_used' } as const;

    const ownedCopy = await loadCopy(tx, userCardId);
    if (!ownedCopy || ownedCopy.userId !== userId) return { kind: 'not_in_deck' } as const;
    const snapshots = parseBattleCardSnapshots(
      userId === duel.challengerId ? duel.challengerCards : duel.opponentCards,
    );
    const copy = snapshots.has(userCardId)
      ? toCopyFromSnapshot(snapshots.get(userCardId)!, ownedCopy)
      : ownedCopy;

    const quizCard = toQuizCard(copy);
    const count = tacticalQuestionsForRarity(copy.card.rarity);
    // The defender answers, so pick against their history and record it.
    const defenderId = userId === duel.challengerId ? duel.opponentId : duel.challengerId;
    const quiz = await getCachedQuiz(quizCard, count, Math.random, defenderId, { tx });
    await markTriviaSeen(defenderId, quiz, tx);
    const defenderHp = userId === duel.challengerId ? duel.opponentHp : duel.challengerHp;

    await tx.tacticalDuel.update({
      where: { id: duelId },
      data: {
        currentQuiz: JSON.parse(JSON.stringify(quiz)) as unknown as object,
        currentAttack: { byUserId: userId, userCardId, atk: copy.card.atk },
      },
    });

    return {
      kind: 'ok',
      duelId,
      turn: {
        attackUserCardId: userCardId,
        attackCard: toFace(copy),
        defenderHp,
        questions: publicBattleQuiz(quiz),
        questionCount: quiz.length,
      },
    } as const;
  });
}

export interface AnsweredTurn {
  correct: number;
  wrong: number;
  damage: number;
  challengerHp: number;
  opponentHp: number;
  over: boolean;
  winnerId: string | null;
  winnerSide: TacticalWinner | null;
  challengerCoins: number;
  opponentCoins: number;
}

export type AnswerTurnResult =
  | { kind: 'ok'; duelId: string; turn: AnsweredTurn }
  | { kind: 'not_found' }
  | { kind: 'not_active' }
  | { kind: 'forbidden' }
  | { kind: 'not_defender' }
  | { kind: 'no_open_turn' }
  | { kind: 'stale_turn' }
  | { kind: 'bad_answers' };

export async function answerTurn(
  userId: string,
  duelId: string,
  answers: unknown,
  attackUserCardId: string,
): Promise<AnswerTurnResult> {
  if (!Array.isArray(answers)) return { kind: 'bad_answers' } as const;

  return prisma.$transaction(async (tx) => {
    // Concurrent/retried submissions must see the first submission's committed
    // state, not grade and pay out the same turn twice.
    await tx.$queryRaw`SELECT "id" FROM "tactical_duels" WHERE "id" = ${duelId} FOR UPDATE`;
    const duel = await tx.tacticalDuel.findUnique({
      where: { id: duelId },
      select: {
        id: true,
        challengerId: true,
        opponentId: true,
        status: true,
        challengerDeck: true,
        opponentDeck: true,
        challengerCards: true,
        opponentCards: true,
        challengerHp: true,
        opponentHp: true,
        challengerMaxHp: true,
        opponentMaxHp: true,
        turnUserId: true,
        usedCards: true,
        currentQuiz: true,
        currentAttack: true,
        updatedAt: true,
      },
    });
    if (!duel) return { kind: 'not_found' } as const;
    if (duel.status !== TACTICAL_STATUS.ACTIVE) return { kind: 'not_active' } as const;
    if (userId !== duel.challengerId && userId !== duel.opponentId) {
      return { kind: 'forbidden' } as const;
    }
    if (isTacticalDuelIdle(duel.updatedAt)) {
      await settleIdleForfeit(tx, duel, new Date());
      return { kind: 'not_active' } as const;
    }

    const attack = duel.currentAttack as {
      byUserId: string;
      userCardId: string;
      atk: number;
    } | null;
    const quiz = duel.currentQuiz as { answerIndex: number }[] | null;
    if (!attack || !quiz) return { kind: 'no_open_turn' } as const;
    // Only the defender answers: the attacker's own turn is already spent.
    if (attack.byUserId === userId) return { kind: 'not_defender' } as const;
    if (attack.userCardId !== attackUserCardId) return { kind: 'stale_turn' } as const;
    if (answers.length !== quiz.length) return { kind: 'bad_answers' } as const;

    const correct = gradeBattleQuiz(
      quiz as unknown as Parameters<typeof gradeBattleQuiz>[0],
      answers,
    );
    const wrong = quiz.length - correct;
    const damage = tacticalDamage(attack.atk, wrong, quiz.length);

    const attackerIsChallenger = attack.byUserId === duel.challengerId;
    const challengerHp = attackerIsChallenger
      ? duel.challengerHp
      : applyTacticalDamage(duel.challengerHp, attack.atk, wrong, quiz.length);
    const opponentHp = attackerIsChallenger
      ? applyTacticalDamage(duel.opponentHp, attack.atk, wrong, quiz.length)
      : duel.opponentHp;
    const usedCards = [...duel.usedCards, attack.userCardId];
    const challengerUsed = usedCards.filter((id) => duel.challengerDeck.includes(id)).length;
    const opponentUsed = usedCards.filter((id) => duel.opponentDeck.includes(id)).length;

    const snapshotById = new Map([
      ...parseBattleCardSnapshots(duel.challengerCards),
      ...parseBattleCardSnapshots(duel.opponentCards),
    ]);
    const allDeckIds = [...duel.challengerDeck, ...duel.opponentDeck];
    const legacyIds = allDeckIds.filter((id) => !snapshotById.has(id));
    const decks = legacyIds.length
      ? await tx.userCard.findMany({
          where: { id: { in: legacyIds } },
          select: { id: true, card: { select: { rarity: true, def: true } } },
        })
      : [];
    const liveById = new Map(decks.map((row) => [row.id, row.card]));
    const cardFor = (id: string) => snapshotById.get(id)?.card ?? liveById.get(id);
    const startingHp = (ids: string[]) =>
      tacticalStartingHp(ids.map((id) => cardFor(id)?.def ?? 0));
    const end = evaluateTacticalEnd({
      challengerHp,
      opponentHp,
      challengerUsed,
      opponentUsed,
      challengerMaxHp: duel.challengerMaxHp ?? startingHp(duel.challengerDeck),
      opponentMaxHp: duel.opponentMaxHp ?? startingHp(duel.opponentDeck),
      lastDefender: attackerIsChallenger ? 'opponent' : 'challenger',
    });

    let winnerId: string | null = null;
    let winnerSide: TacticalWinner | null = null;
    let challengerCoins = 0;
    let opponentCoins = 0;

    if (end.over && end.winner) {
      winnerSide = end.winner;
      winnerId =
        end.winner === 'draw'
          ? null
          : end.winner === 'challenger'
            ? duel.challengerId
            : duel.opponentId;

      const rarityOf = (ids: string[]): RarityTier[] =>
        ids.map((id) => cardFor(id)?.rarity ?? ('COMMON' as RarityTier));
      const purse = tacticalRewards(
        end.winner,
        rarityOf(duel.challengerDeck),
        rarityOf(duel.opponentDeck),
      );
      challengerCoins = purse.challengerCoins;
      opponentCoins = purse.opponentCoins;

      await tx.user.update({
        where: { id: duel.challengerId },
        data: { coins: { increment: challengerCoins } },
      });
      await tx.user.update({
        where: { id: duel.opponentId },
        data: { coins: { increment: opponentCoins } },
      });

      if (winnerId) await recordGuildActivity(tx, winnerId, `tactical:${duelId}`, 'BATTLE', 500);

      // Coins, guild points and the terminal status must commit together.
      // Otherwise an award failure after settlement cannot be retried safely.
      for (const participantId of [duel.challengerId, duel.opponentId]) {
        const seat = await tx.guildMember.findUnique({
          where: { userId: participantId },
          select: { guildId: true },
        });
        if (!seat) continue;
        const points =
          participantId === winnerId ? BATTLE_VICTORY_POINTS : BATTLE_PARTICIPATION_POINTS;
        await tx.guildMember.update({
          where: { userId: participantId },
          data: { monthlyPointsContributed: { increment: points } },
        });
        await tx.guild.update({
          where: { id: seat.guildId },
          data: { monthlyPoints: { increment: points } },
        });
      }

      await tx.tacticalDuel.update({
        where: { id: duelId },
        data: {
          status: TACTICAL_STATUS.COMPLETED,
          challengerHp,
          opponentHp,
          usedCards,
          winnerId,
          currentQuiz: Prisma.DbNull,
          currentAttack: Prisma.DbNull,
          resolvedAt: new Date(),
        },
      });
    } else {
      await tx.tacticalDuel.update({
        where: { id: duelId },
        data: {
          challengerHp,
          opponentHp,
          usedCards,
          // The defender answers, then the attack passes to them.
          turnUserId: userId,
          currentQuiz: Prisma.DbNull,
          currentAttack: Prisma.DbNull,
        },
      });
    }

    return {
      kind: 'ok',
      duelId,
      turn: {
        correct,
        wrong,
        damage,
        challengerHp,
        opponentHp,
        over: end.over,
        winnerId,
        winnerSide,
        challengerCoins,
        opponentCoins,
      },
    } as const;
  });
}

export interface TacticalDuelView {
  id: string;
  status: string;
  challenger: { id: string; username: string };
  opponent: { id: string; username: string };
  challengerHp: number;
  opponentHp: number;
  challengerMaxHp: number;
  opponentMaxHp: number;
  challengerDeck: BattleCardFace[];
  opponentDeck: BattleCardFace[];
  usedCards: string[];
  turnUserId: string | null;
  winnerId: string | null;
  /** Open turn, visible only to its defender (attacker sees `turnOpen`). */
  openTurn: OpenTurn | null;
  turnOpen: boolean;
  resolvedAt: string | null;
  /** Closed after a day with no move, so no WikiCoins were paid. */
  abandoned: boolean;
}

export async function getTacticalDuel(
  duelId: string,
  viewerId: string,
): Promise<{ view: TacticalDuelView } | { error: 'not_found' | 'forbidden' }> {
  const duel = await prisma.tacticalDuel.findUnique({
    where: { id: duelId },
    select: {
      id: true,
      status: true,
      challengerId: true,
      opponentId: true,
      challengerDeck: true,
      opponentDeck: true,
      challengerCards: true,
      opponentCards: true,
      challengerHp: true,
      opponentHp: true,
      challengerMaxHp: true,
      opponentMaxHp: true,
      turnUserId: true,
      usedCards: true,
      winnerId: true,
      currentQuiz: true,
      currentAttack: true,
      resolvedAt: true,
      updatedAt: true,
      challenger: { select: { id: true, username: true } },
      opponent: { select: { id: true, username: true } },
    },
  });
  if (!duel) return { error: 'not_found' };
  if (viewerId !== duel.challengerId && viewerId !== duel.opponentId) {
    return { error: 'forbidden' };
  }
  // An abandoned duel is closed the first time anyone looks at it, so the
  // view below always shows the forfeit instead of a turn nobody will play.
  if (duel.status === TACTICAL_STATUS.ACTIVE && isTacticalDuelIdle(duel.updatedAt)) {
    if (await forfeitIdleTacticalDuel(duelId)) return getTacticalDuel(duelId, viewerId);
  }

  const snapshots = new Map([
    ...parseBattleCardSnapshots(duel.challengerCards),
    ...parseBattleCardSnapshots(duel.opponentCards),
  ]);
  const deckIds = [...duel.challengerDeck, ...duel.opponentDeck];
  const missingSnapshotIds = deckIds.filter((id) => !snapshots.has(id));
  const copies = missingSnapshotIds.length
    ? await prisma.userCard.findMany({
        where: { id: { in: missingSnapshotIds } },
        select: {
          id: true,
          userId: true,
          card: {
            select: {
              id: true,
              wikiTitle: true,
              displayTitle: true,
              imageUrl: true,
              customImageUrl: true,
              rarity: true,
              atk: true,
              def: true,
            },
          },
        },
      })
    : [];
  const faces = new Map(copies.map((copy) => [copy.id, toFace(copy as BattleCopy)]));
  const faceOf = (id: string): BattleCardFace | null => {
    const snapshot = snapshots.get(id);
    return snapshot ? toFace(toCopyFromSnapshot(snapshot)) : (faces.get(id) ?? null);
  };

  const attack = duel.currentAttack as { byUserId: string; userCardId: string; atk: number } | null;
  const quiz = duel.currentQuiz as BattleQuizQuestion[] | null;
  let openTurn: OpenTurn | null = null;
  if (attack && quiz && attack.byUserId !== viewerId) {
    const face = faceOf(attack.userCardId);
    if (face) {
      openTurn = {
        attackUserCardId: attack.userCardId,
        attackCard: face,
        defenderHp: attack.byUserId === duel.challengerId ? duel.opponentHp : duel.challengerHp,
        questions: publicBattleQuiz(quiz),
        questionCount: quiz.length,
      };
    }
  }

  return {
    view: {
      id: duel.id,
      status: duel.status,
      challenger: duel.challenger,
      opponent: duel.opponent,
      challengerHp: duel.challengerHp,
      opponentHp: duel.opponentHp,
      challengerMaxHp:
        duel.challengerMaxHp ??
        tacticalStartingHp(duel.challengerDeck.map((id) => faceOf(id)?.def ?? 0)),
      opponentMaxHp:
        duel.opponentMaxHp ??
        tacticalStartingHp(duel.opponentDeck.map((id) => faceOf(id)?.def ?? 0)),
      challengerDeck: duel.challengerDeck
        .map(faceOf)
        .filter((face): face is BattleCardFace => face !== null),
      opponentDeck: duel.opponentDeck
        .map(faceOf)
        .filter((face): face is BattleCardFace => face !== null),
      usedCards: duel.usedCards,
      turnUserId: duel.turnUserId,
      winnerId: duel.winnerId,
      openTurn,
      turnOpen: attack !== null && quiz !== null,
      resolvedAt: duel.resolvedAt?.toISOString() ?? null,
      abandoned: tacticalDuelWasAbandoned(duel),
    },
  };
}

export async function listTacticalDuels(userId: string): Promise<{
  incoming: {
    id: string;
    status: string;
    challenger: { id: string; username: string };
    createdAt: string;
  }[];
  outgoing: {
    id: string;
    status: string;
    opponent: { id: string; username: string };
    createdAt: string;
  }[];
  active: {
    id: string;
    opponent: { id: string; username: string };
    turnMine: boolean;
    createdAt: string;
  }[];
}> {
  const [incoming, outgoing, mine] = await Promise.all([
    prisma.tacticalDuel.findMany({
      where: { opponentId: userId, status: TACTICAL_STATUS.CHALLENGED },
      select: {
        id: true,
        status: true,
        createdAt: true,
        challenger: { select: { id: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.tacticalDuel.findMany({
      where: { challengerId: userId, status: TACTICAL_STATUS.CHALLENGED },
      select: {
        id: true,
        status: true,
        createdAt: true,
        opponent: { select: { id: true, username: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.tacticalDuel.findMany({
      where: {
        OR: [{ challengerId: userId }, { opponentId: userId }],
        status: TACTICAL_STATUS.ACTIVE,
      },
      select: {
        id: true,
        challengerId: true,
        opponentId: true,
        turnUserId: true,
        createdAt: true,
        updatedAt: true,
        challenger: { select: { id: true, username: true } },
        opponent: { select: { id: true, username: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    }),
  ]);

  // Abandoned duels are forfeited here too, so they leave the active list
  // (and stop counting toward the player's open battles) on the next visit.
  const forfeited = new Set<string>();
  for (const row of mine) {
    if (isTacticalDuelIdle(row.updatedAt) && (await forfeitIdleTacticalDuel(row.id))) {
      forfeited.add(row.id);
    }
  }

  return {
    incoming: incoming.map((row) => ({
      id: row.id,
      status: row.status,
      challenger: row.challenger,
      createdAt: row.createdAt.toISOString(),
    })),
    outgoing: outgoing.map((row) => ({
      id: row.id,
      status: row.status,
      opponent: row.opponent,
      createdAt: row.createdAt.toISOString(),
    })),
    active: mine
      .filter((row) => !forfeited.has(row.id))
      .map((row) => ({
        id: row.id,
        opponent: row.challengerId === userId ? row.opponent : row.challenger,
        turnMine: row.turnUserId === userId,
        createdAt: row.createdAt.toISOString(),
      })),
  };
}

// ---------------------------------------------------------------------------
// Group battle rooms
// ---------------------------------------------------------------------------

export const ROOM_STATUS = {
  LOBBY: 'LOBBY',
  ACTIVE: 'ACTIVE',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

export const INVITE_STATUS = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
} as const;

export type CreateRoomResult =
  | { kind: 'ok'; roomId: string; code: string }
  | { kind: 'not_owned' }
  | { kind: 'locked' }
  | { kind: 'allowance_exhausted'; used: number; limit: number };

class RoomCodeExhaustedError extends Error {}

export async function createRoom(
  hostId: string,
  userCardId: string,
  limit: number,
  random: () => number = Math.random,
): Promise<CreateRoomResult> {
  if (typeof userCardId !== 'string' || userCardId === '') {
    return { kind: 'not_owned' } as const;
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await lockUserCardRows(tx, [userCardId]);
      if (await hasBattleLockedCopy(tx, [userCardId])) return { kind: 'locked' } as const;
      const copy = await loadCopy(tx, userCardId);
      if (!copy || copy.userId !== hostId) return { kind: 'not_owned' } as const;
      if (copy.inAuction) return { kind: 'locked' } as const;
      const live = await tx.auction.findFirst({
        where: { userCardId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (live) return { kind: 'locked' } as const;

      const allowance = await consumeDuelAllowance(hostId, limit, tx);
      if (!allowance.allowed) {
        return {
          kind: 'allowance_exhausted',
          used: allowance.used,
          limit: allowance.limit,
        } as const;
      }

      // ON CONFLICT DO NOTHING keeps the transaction usable after a collision.
      // Catching a unique-constraint exception inside Postgres does not.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = makeRoomCode(random);
        const roomId = randomUUID();
        const inserted = await tx.battleRoom.createMany({
          data: { id: roomId, code, hostId, status: ROOM_STATUS.LOBBY },
          skipDuplicates: true,
        });
        if (inserted.count === 1) {
          await tx.roomMember.create({
            data: { roomId, userId: hostId, userCardId },
          });
          return { kind: 'ok', roomId, code } as const;
        }
      }
      // Roll back allowance as well if every code collides.
      throw new RoomCodeExhaustedError();
    });
  } catch (error) {
    if (error instanceof RoomCodeExhaustedError) return { kind: 'locked' } as const;
    throw error;
  }
}

export type JoinRoomResult =
  | { kind: 'ok'; roomId: string }
  | { kind: 'not_found' }
  | { kind: 'not_lobby' }
  | { kind: 'full' }
  | { kind: 'already_joined' }
  | { kind: 'not_owned' }
  | { kind: 'locked' }
  | { kind: 'allowance_exhausted'; used: number; limit: number };

export async function joinRoom(
  userId: string,
  code: string,
  userCardId: string,
  limit: number,
): Promise<JoinRoomResult> {
  if (typeof userCardId !== 'string' || userCardId === '') {
    return { kind: 'not_owned' } as const;
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "code" = ${code} FOR UPDATE`;
    const room = await tx.battleRoom.findUnique({
      where: { code },
      select: { id: true, status: true, _count: { select: { members: true } } },
    });
    if (!room) return { kind: 'not_found' } as const;
    if (room.status !== ROOM_STATUS.LOBBY) return { kind: 'not_lobby' } as const;
    if (room._count.members >= ROOM_MAX_PLAYERS) return { kind: 'full' } as const;

    const existing = await tx.roomMember.findUnique({
      where: { roomId_userId: { roomId: room.id, userId } },
      select: { id: true },
    });
    if (existing) return { kind: 'already_joined' } as const;

    await lockUserCardRows(tx, [userCardId]);
    if (await hasBattleLockedCopy(tx, [userCardId])) return { kind: 'locked' } as const;
    const copy = await loadCopy(tx, userCardId);
    if (!copy || copy.userId !== userId) return { kind: 'not_owned' } as const;
    if (copy.inAuction) return { kind: 'locked' } as const;
    const live = await tx.auction.findFirst({
      where: { userCardId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (live) return { kind: 'locked' } as const;

    const allowance = await consumeDuelAllowance(userId, limit, tx);
    if (!allowance.allowed) {
      return { kind: 'allowance_exhausted', used: allowance.used, limit: allowance.limit } as const;
    }

    await tx.roomMember.create({ data: { roomId: room.id, userId, userCardId } });
    return { kind: 'ok', roomId: room.id } as const;
  });
}

export type InviteResult =
  | { kind: 'ok'; inviteId: string }
  | { kind: 'not_found' }
  | { kind: 'not_lobby' }
  | { kind: 'forbidden' }
  | { kind: 'invitee_not_found' }
  | { kind: 'self_invite' }
  | { kind: 'already_member' };

export async function inviteToRoom(
  inviterId: string,
  roomId: string,
  inviteeId: string,
): Promise<InviteResult> {
  if (inviterId === inviteeId) return { kind: 'self_invite' } as const;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "id" = ${roomId} FOR UPDATE`;
    const room = await tx.battleRoom.findUnique({
      where: { id: roomId },
      select: { id: true, status: true },
    });
    if (!room) return { kind: 'not_found' } as const;
    if (room.status !== ROOM_STATUS.LOBBY) return { kind: 'not_lobby' } as const;

    const membership = await tx.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: inviterId } },
      select: { id: true },
    });
    if (!membership) return { kind: 'forbidden' } as const;

    const invitee = await tx.user.findUnique({ where: { id: inviteeId }, select: { id: true } });
    if (!invitee) return { kind: 'invitee_not_found' } as const;

    const already = await tx.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: inviteeId } },
      select: { id: true },
    });
    if (already) return { kind: 'already_member' } as const;

    const invite = await tx.roomInvite.upsert({
      where: { roomId_inviteeId: { roomId, inviteeId } },
      create: { roomId, inviterId, inviteeId, status: INVITE_STATUS.PENDING },
      update: { status: INVITE_STATUS.PENDING, inviterId },
      select: { id: true },
    });
    return { kind: 'ok', inviteId: invite.id } as const;
  });
}

export type AnswerInviteResult =
  | { kind: 'ok'; roomId: string; status: string }
  | { kind: 'not_found' }
  | { kind: 'not_invitee' }
  | { kind: 'not_pending' }
  | { kind: 'not_lobby' }
  | { kind: 'full' }
  | { kind: 'not_owned' }
  | { kind: 'locked' }
  | { kind: 'allowance_exhausted'; used: number; limit: number };

export async function answerInvite(
  inviteeId: string,
  inviteId: string,
  accept: boolean,
  userCardId?: string,
  limit?: number,
): Promise<AnswerInviteResult> {
  const invite = await prisma.roomInvite.findUnique({
    where: { id: inviteId },
    select: { id: true, roomId: true, inviteeId: true, status: true },
  });
  if (!invite) return { kind: 'not_found' } as const;
  if (invite.inviteeId !== inviteeId) return { kind: 'not_invitee' } as const;
  if (invite.status !== INVITE_STATUS.PENDING) return { kind: 'not_pending' } as const;

  if (!accept) {
    const changed = await prisma.roomInvite.updateMany({
      where: { id: inviteId, status: INVITE_STATUS.PENDING },
      data: { status: INVITE_STATUS.DECLINED },
    });
    if (changed.count === 0) return { kind: 'not_pending' } as const;
    return { kind: 'ok', roomId: invite.roomId, status: INVITE_STATUS.DECLINED } as const;
  }

  if (typeof userCardId !== 'string' || userCardId === '' || typeof limit !== 'number') {
    return { kind: 'not_owned' } as const;
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "id" = ${invite.roomId} FOR UPDATE`;
    // Recheck under a row lock: the invitation could have been declined after
    // the initial lookup. Lock room first, matching inviteToRoom's order.
    await tx.$queryRaw`SELECT "id" FROM "room_invites" WHERE "id" = ${inviteId} FOR UPDATE`;
    const currentInvite = await tx.roomInvite.findUnique({
      where: { id: inviteId },
      select: { status: true },
    });
    if (!currentInvite || currentInvite.status !== INVITE_STATUS.PENDING) {
      return { kind: 'not_pending' } as const;
    }
    const room = await tx.battleRoom.findUnique({
      where: { id: invite.roomId },
      select: { id: true, status: true, _count: { select: { members: true } } },
    });
    if (!room) return { kind: 'not_found' } as const;
    if (room.status !== ROOM_STATUS.LOBBY) return { kind: 'not_lobby' } as const;
    if (room._count.members >= ROOM_MAX_PLAYERS) return { kind: 'full' } as const;

    const existing = await tx.roomMember.findUnique({
      where: { roomId_userId: { roomId: room.id, userId: inviteeId } },
      select: { id: true },
    });
    if (existing) {
      await tx.roomInvite.update({
        where: { id: inviteId },
        data: { status: INVITE_STATUS.ACCEPTED },
      });
      return { kind: 'ok', roomId: room.id, status: INVITE_STATUS.ACCEPTED } as const;
    }

    await lockUserCardRows(tx, [userCardId]);
    if (await hasBattleLockedCopy(tx, [userCardId])) return { kind: 'locked' } as const;
    const copy = await loadCopy(tx, userCardId);
    if (!copy || copy.userId !== inviteeId) return { kind: 'not_owned' } as const;
    if (copy.inAuction) return { kind: 'locked' } as const;
    const live = await tx.auction.findFirst({
      where: { userCardId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (live) return { kind: 'locked' } as const;

    const allowance = await consumeDuelAllowance(inviteeId, limit, tx);
    if (!allowance.allowed) {
      return { kind: 'allowance_exhausted', used: allowance.used, limit: allowance.limit } as const;
    }

    await tx.roomMember.create({ data: { roomId: room.id, userId: inviteeId, userCardId } });
    await tx.roomInvite.update({
      where: { id: inviteId },
      data: { status: INVITE_STATUS.ACCEPTED },
    });
    return { kind: 'ok', roomId: room.id, status: INVITE_STATUS.ACCEPTED } as const;
  });
}

export type ReadyResult =
  | { kind: 'ok'; roomId: string; ready: boolean }
  | { kind: 'not_found' }
  | { kind: 'not_member' }
  | { kind: 'not_lobby' }
  | { kind: 'not_owned' }
  | { kind: 'locked' };

export async function setReady(
  userId: string,
  roomId: string,
  ready: boolean,
  userCardId?: string,
): Promise<ReadyResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "id" = ${roomId} FOR UPDATE`;
    const room = await tx.battleRoom.findUnique({
      where: { id: roomId },
      select: { id: true, status: true },
    });
    if (!room) return { kind: 'not_found' } as const;
    if (room.status !== ROOM_STATUS.LOBBY) return { kind: 'not_lobby' } as const;

    const member = await tx.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { id: true, userCardId: true },
    });
    if (!member) return { kind: 'not_member' } as const;

    const selectingCard =
      typeof userCardId === 'string' && userCardId !== '' && userCardId !== member.userCardId;
    const nextCardId = selectingCard ? (userCardId as string) : member.userCardId;
    if (ready || selectingCard) {
      await lockUserCardRows(tx, [nextCardId]);
      const copy = await loadCopy(tx, nextCardId);
      if (!copy || copy.userId !== userId) return { kind: 'not_owned' } as const;
      if (copy.inAuction) return { kind: 'locked' } as const;
      const live = await tx.auction.findFirst({
        where: { userCardId: nextCardId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (live) return { kind: 'locked' } as const;
      if (ready && (await hasBattleLockedCopy(tx, [nextCardId], roomId))) {
        return { kind: 'locked' } as const;
      }
    }

    await tx.roomMember.update({
      where: { id: member.id },
      data: { ready, userCardId: nextCardId },
    });
    return { kind: 'ok', roomId, ready } as const;
  });
}

export type LaunchResult =
  | { kind: 'ok'; roomId: string; rounds: number }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'not_lobby' }
  | { kind: 'too_few' }
  | { kind: 'not_ready' }
  | { kind: 'locked' };

export async function launchRoom(
  hostId: string,
  roomId: string,
  random: () => number = Math.random,
): Promise<LaunchResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "id" = ${roomId} FOR UPDATE`;
    const room = await tx.battleRoom.findUnique({
      where: { id: roomId },
      select: {
        id: true,
        hostId: true,
        status: true,
        members: { select: { userId: true, userCardId: true, ready: true } },
      },
    });
    if (!room) return { kind: 'not_found' } as const;
    if (room.hostId !== hostId) return { kind: 'forbidden' } as const;
    if (room.status !== ROOM_STATUS.LOBBY) return { kind: 'not_lobby' } as const;
    if (room.members.length < 2) return { kind: 'too_few' } as const;
    if (room.members.some((member) => !member.ready)) return { kind: 'not_ready' } as const;

    const fieldedCopyIds = room.members.map((member) => member.userCardId);
    await lockUserCardRows(tx, fieldedCopyIds);
    if (await hasBattleLockedCopy(tx, fieldedCopyIds, roomId)) return { kind: 'locked' } as const;
    const copies = await tx.userCard.findMany({
      where: { id: { in: fieldedCopyIds } },
      select: {
        id: true,
        userId: true,
        inAuction: true,
        card: {
          select: {
            id: true,
            wikiTitle: true,
            displayTitle: true,
            snippet: true,
            imageUrl: true,
            customImageUrl: true,
            rarity: true,
            atk: true,
            def: true,
            pageviews: true,
            categories: true,
          },
        },
      },
    });
    const byId = new Map(copies.map((copy) => [copy.id, copy]));
    if (
      copies.length !== fieldedCopyIds.length ||
      room.members.some((member) => {
        const copy = byId.get(member.userCardId);
        return !copy || copy.userId !== member.userId || copy.inAuction;
      })
    ) {
      return { kind: 'locked' } as const;
    }
    const liveAuction = await tx.auction.findFirst({
      where: { userCardId: { in: fieldedCopyIds }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (liveAuction) return { kind: 'locked' } as const;

    // Sequence every fielded card in random order (Fisher-Yates).
    const order = room.members.map((member) => member.userCardId);
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const left = order[i] as string;
      const right = order[j] as string;
      order[i] = right;
      order[j] = left;
    }

    const copyById = new Map(copies.map((copy) => [copy.id, copy as BattleCopy]));
    const snapshots = order.map((id) => {
      const copy = copyById.get(id);
      return copy ? snapshotBattleCard(id, copy.card) : null;
    });
    if (snapshots.some((snapshot) => snapshot === null)) return { kind: 'not_found' } as const;
    const validSnapshots = snapshots as BattleCardSnapshot[];
    const first = toCopyFromSnapshot(validSnapshots[0]!);
    const quiz = await getCachedQuiz(
      toQuizCard(first),
      tacticalQuestionsForRarity(first.card.rarity),
      Math.random,
      null,
      { tx },
    );

    await tx.battleRoom.update({
      where: { id: roomId },
      data: {
        status: ROOM_STATUS.ACTIVE,
        cardOrder: order,
        roundIndex: 0,
        cardSnapshots: toSnapshotJson(validSnapshots),
        currentQuiz: JSON.parse(JSON.stringify(quiz)) as unknown as object,
      },
    });
    return { kind: 'ok', roomId, rounds: order.length } as const;
  });
}

export interface RoomRoundView {
  index: number;
  rounds: number;
  attackCard: BattleCardFace | null;
  questions: PublicBattleQuestion[];
  answered: boolean;
  answersIn: number;
  answersNeeded: number;
}

export type AnswerRoundResult =
  | {
      kind: 'ok';
      roomId: string;
      correct: number;
      points: number;
      score: number;
      advanced: boolean;
      completed: boolean;
    }
  | { kind: 'not_found' }
  | { kind: 'not_active' }
  | { kind: 'not_member' }
  | { kind: 'no_open_round' }
  | { kind: 'bad_answers' }
  | { kind: 'stale_round' }
  | { kind: 'already_answered' };

export async function answerRound(
  userId: string,
  roomId: string,
  answers: unknown,
  roundIndex: number,
): Promise<AnswerRoundResult> {
  if (!Array.isArray(answers) || !Number.isSafeInteger(roundIndex) || roundIndex < 0) {
    return { kind: 'bad_answers' } as const;
  }

  return prisma.$transaction(async (tx) => {
    // Without the room lock, two final respondents can each count only
    // committed answers and leave a fully-answered round stuck forever.
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "id" = ${roomId} FOR UPDATE`;
    const room = await tx.battleRoom.findUnique({
      where: { id: roomId },
      select: {
        id: true,
        status: true,
        cardOrder: true,
        roundIndex: true,
        currentQuiz: true,
        cardSnapshots: true,
        members: { select: { userId: true, userCardId: true, score: true } },
      },
    });
    if (!room) return { kind: 'not_found' } as const;
    if (room.status !== ROOM_STATUS.ACTIVE) return { kind: 'not_active' } as const;

    const member = room.members.find((entry) => entry.userId === userId);
    if (!member) return { kind: 'not_member' } as const;
    if (room.roundIndex !== roundIndex) return { kind: 'stale_round' } as const;

    const quiz = room.currentQuiz as BattleQuizQuestion[] | null;
    const attackId = room.cardOrder[room.roundIndex];
    if (!quiz || !attackId) return { kind: 'no_open_round' } as const;
    if (answers.length !== quiz.length) return { kind: 'bad_answers' } as const;

    const existing = await tx.battleAnswer.findUnique({
      where: { roomId_roundIndex_userId: { roomId, roundIndex: room.roundIndex, userId } },
      select: { id: true },
    });
    if (existing) return { kind: 'already_answered' } as const;

    const correct = gradeBattleQuiz(quiz, answers);
    const snapshots = parseBattleCardSnapshots(room.cardSnapshots);
    const attack = snapshots.has(attackId)
      ? toCopyFromSnapshot(snapshots.get(attackId)!)
      : await loadCopy(tx, attackId);
    const points = battleRoundPoints(correct, attack?.card.rarity ?? 'COMMON');

    await tx.battleAnswer.create({
      data: { roomId, roundIndex: room.roundIndex, userId, correct },
    });
    const updated = await tx.roomMember.update({
      where: { roomId_userId: { roomId, userId } },
      data: { score: { increment: points } },
      select: { score: true },
    });

    const answeredCount = await tx.battleAnswer.count({
      where: { roomId, roundIndex: room.roundIndex },
    });

    let advanced = false;
    let completed = false;
    if (answeredCount >= room.members.length) {
      advanced = true;
      const nextIndex = room.roundIndex + 1;
      if (nextIndex >= room.cardOrder.length) {
        completed = true;
        await tx.battleRoom.update({
          where: { id: roomId },
          data: { status: ROOM_STATUS.COMPLETED, currentQuiz: Prisma.DbNull },
        });
        await payoutRoom(tx, roomId);
      } else {
        const nextId = room.cardOrder[nextIndex] as string;
        const next = snapshots.has(nextId)
          ? toCopyFromSnapshot(snapshots.get(nextId)!)
          : await loadCopy(tx, nextId);
        const nextQuiz = next
          ? await getCachedQuiz(
              toQuizCard(next),
              tacticalQuestionsForRarity(next.card.rarity),
              Math.random,
              null,
              { tx },
            )
          : [];
        await tx.battleRoom.update({
          where: { id: roomId },
          data: {
            roundIndex: nextIndex,
            currentQuiz: JSON.parse(JSON.stringify(nextQuiz)) as unknown as object,
          },
        });
      }
    }

    return {
      kind: 'ok',
      roomId,
      correct,
      points,
      score: updated.score,
      advanced,
      completed,
    } as const;
  });
}

/**
 * End a group room whose round has sat open past the idle window: players
 * who never answered simply score nothing for it, and the room pays out by
 * the scores it has. Returns true when this call ended it.
 */
export async function finishIdleRoom(roomId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "battle_rooms" WHERE "id" = ${roomId} FOR UPDATE`;
    const room = await tx.battleRoom.findUnique({
      where: { id: roomId },
      select: { status: true, updatedAt: true },
    });
    if (!room || room.status !== ROOM_STATUS.ACTIVE) return false;
    if (!isRoomIdle(room.updatedAt)) return false;
    await tx.battleRoom.update({
      where: { id: roomId },
      data: { status: ROOM_STATUS.COMPLETED, currentQuiz: Prisma.DbNull },
    });
    await payoutRoom(tx, roomId);
    return true;
  });
}

/** Placement purses at completion: leaderboard order, ties share placement. */
async function payoutRoom(tx: Prisma.TransactionClient, roomId: string): Promise<void> {
  const members = await tx.roomMember.findMany({
    where: { roomId },
    select: { userId: true, score: true },
    orderBy: [{ score: 'desc' }, { userId: 'asc' }],
  });
  let place = 0;
  let lastScore: number | null = null;
  for (let index = 0; index < members.length; index += 1) {
    const member = members[index];
    if (!member) continue;
    if (lastScore === null || member.score !== lastScore) {
      place = index + 1;
      lastScore = member.score;
    }
    const purse = placementPayout(place);
    await tx.user.update({
      where: { id: member.userId },
      data: { coins: { increment: purse } },
    });
    // Monthly guild points ride with the coins: the table-topper takes the
    // victory purse, the room takes participation. Guildless members are a
    // silent no-op (no seat, no points).
    const points = place === 1 ? BATTLE_VICTORY_POINTS : BATTLE_PARTICIPATION_POINTS;
    const seat = await tx.guildMember.findFirst({
      where: { userId: member.userId },
      select: { guildId: true },
    });
    if (seat) {
      await tx.guildMember.updateMany({
        where: { userId: member.userId },
        data: { monthlyPointsContributed: { increment: points } },
      });
      await tx.guild.update({
        where: { id: seat.guildId },
        data: { monthlyPoints: { increment: points } },
      });
    }
    // Feeds the weekly players board the same way a tactical duel win does
    // (`recordGuildActivity`'s player_activities insert) - without this, a
    // group battle result never appears on the weekly leaderboard.
    await recordGuildActivity(
      tx,
      member.userId,
      `group:${roomId}:${member.userId}`,
      'BATTLE',
      points,
    );
  }
}

export interface RoomMemberView {
  userId: string;
  username: string;
  ready: boolean;
  score: number;
  isHost: boolean;
  card: BattleCardFace | null;
}

export interface RoomView {
  id: string;
  code: string;
  status: string;
  hostId: string;
  isMember: boolean;
  isHost: boolean;
  members: RoomMemberView[];
  round: RoomRoundView | null;
  leaderboard: Array<{
    userId: string;
    username: string;
    score: number;
    place: number;
    payout: number | null;
  }>;
  myInvite: { id: string; status: string } | null;
}

export async function getRoom(
  roomId: string,
  viewerId: string | null,
): Promise<{ view: RoomView } | { error: 'not_found' }> {
  const room = await prisma.battleRoom.findUnique({
    where: { id: roomId },
    select: {
      id: true,
      code: true,
      status: true,
      hostId: true,
      cardOrder: true,
      roundIndex: true,
      currentQuiz: true,
      cardSnapshots: true,
      updatedAt: true,
      members: {
        select: {
          userId: true,
          ready: true,
          score: true,
          userCardId: true,
          user: { select: { id: true, username: true } },
        },
        orderBy: [{ score: 'desc' }, { userId: 'asc' }],
      },
    },
  });
  if (!room) return { error: 'not_found' };
  if (room.status === ROOM_STATUS.ACTIVE && isRoomIdle(room.updatedAt)) {
    if (await finishIdleRoom(roomId)) return getRoom(roomId, viewerId);
  }

  const snapshots = parseBattleCardSnapshots(room.cardSnapshots);
  const missingSnapshotIds = room.members
    .map((member) => member.userCardId)
    .filter((id) => !snapshots.has(id));
  const copies = missingSnapshotIds.length
    ? await prisma.userCard.findMany({
        where: { id: { in: missingSnapshotIds } },
        select: {
          id: true,
          card: {
            select: {
              id: true,
              wikiTitle: true,
              displayTitle: true,
              imageUrl: true,
              customImageUrl: true,
              rarity: true,
              atk: true,
              def: true,
            },
          },
        },
      })
    : [];
  const liveFaces = new Map(copies.map((copy) => [copy.id, toFace(copy as BattleCopy)]));
  const faceOf = (id: string): BattleCardFace | null => {
    const snapshot = snapshots.get(id);
    return snapshot ? toFace(toCopyFromSnapshot(snapshot)) : (liveFaces.get(id) ?? null);
  };

  const isMember = viewerId !== null && room.members.some((member) => member.userId === viewerId);
  const quiz = room.currentQuiz as BattleQuizQuestion[] | null;
  const attackId = room.cardOrder[room.roundIndex];

  let round: RoomRoundView | null = null;
  if (room.status === ROOM_STATUS.ACTIVE && attackId) {
    const answered = viewerId
      ? await prisma.battleAnswer.findUnique({
          where: {
            roomId_roundIndex_userId: { roomId, roundIndex: room.roundIndex, userId: viewerId },
          },
          select: { id: true },
        })
      : null;
    const answersIn = await prisma.battleAnswer.count({
      where: { roomId, roundIndex: room.roundIndex },
    });
    round = {
      index: room.roundIndex,
      rounds: room.cardOrder.length,
      attackCard: faceOf(attackId),
      questions: quiz && isMember ? publicBattleQuiz(quiz) : [],
      answered: answered !== null,
      answersIn,
      answersNeeded: room.members.length,
    };
  }

  let place = 0;
  let lastScore: number | null = null;
  const leaderboard = room.members.map((member, index) => {
    if (lastScore === null || member.score !== lastScore) {
      place = index + 1;
      lastScore = member.score;
    }
    return {
      userId: member.userId,
      username: member.user.username,
      score: member.score,
      place,
      payout: room.status === ROOM_STATUS.COMPLETED ? placementPayout(place) : null,
    };
  });

  const myInvite =
    viewerId === null
      ? null
      : await prisma.roomInvite.findUnique({
          where: { roomId_inviteeId: { roomId, inviteeId: viewerId } },
          select: { id: true, status: true },
        });

  return {
    view: {
      id: room.id,
      code: room.code,
      status: room.status,
      hostId: room.hostId,
      isMember,
      isHost: viewerId !== null && viewerId === room.hostId,
      members: room.members.map((member) => ({
        userId: member.userId,
        username: member.user.username,
        ready: member.ready,
        score: member.score,
        isHost: member.userId === room.hostId,
        card: faceOf(member.userCardId),
      })),
      round,
      leaderboard,
      myInvite,
    },
  };
}

export async function listMyRooms(userId: string): Promise<{
  mine: { id: string; code: string; status: string; members: number }[];
  invites: { id: string; roomCode: string; inviter: string; status: string }[];
}> {
  const [memberships, invites] = await Promise.all([
    prisma.roomMember.findMany({
      where: { userId },
      select: {
        room: {
          select: {
            id: true,
            code: true,
            status: true,
            _count: { select: { members: true } },
          },
        },
      },
      orderBy: { room: { updatedAt: 'desc' } },
      take: 20,
    }),
    prisma.roomInvite.findMany({
      where: { inviteeId: userId, status: INVITE_STATUS.PENDING },
      select: {
        id: true,
        status: true,
        inviter: { select: { username: true } },
        room: { select: { code: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);

  return {
    mine: memberships.map((entry) => ({
      id: entry.room.id,
      code: entry.room.code,
      status: entry.room.status,
      members: entry.room._count.members,
    })),
    invites: invites.map((entry) => ({
      id: entry.id,
      roomCode: entry.room.code,
      inviter: entry.inviter.username,
      status: entry.status,
    })),
  };
}

export async function cancelRoom(
  hostId: string,
  roomId: string,
): Promise<
  | { kind: 'ok'; roomId: string }
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'not_lobby' }
> {
  const room = await prisma.battleRoom.findUnique({
    where: { id: roomId },
    select: { id: true, hostId: true, status: true },
  });
  if (!room) return { kind: 'not_found' };
  if (room.hostId !== hostId) return { kind: 'forbidden' };
  if (room.status !== ROOM_STATUS.LOBBY) return { kind: 'not_lobby' };
  const changed = await prisma.battleRoom.updateMany({
    where: { id: roomId, status: ROOM_STATUS.LOBBY },
    data: { status: ROOM_STATUS.CANCELLED },
  });
  if (changed.count === 0) return { kind: 'not_lobby' };
  return { kind: 'ok', roomId };
}
