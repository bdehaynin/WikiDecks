import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as TriviaModule from './trivia';

vi.mock('server-only', () => ({}));
vi.mock('./guilds', () => ({ awardBattlePoints: vi.fn(async () => ({})) }));
vi.mock('./duels', () => ({ consumeDuelAllowance: vi.fn() }));
vi.mock('./trivia', async (importOriginal) => ({
  ...(await importOriginal<typeof TriviaModule>()),
  loadTriviaQuizzes: vi.fn(async () => new Map()),
  markTriviaSeen: vi.fn(async () => {}),
}));
vi.mock('./trivia-on-demand', () => ({ requestTriviaFor: vi.fn() }));
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    tacticalDuel: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    battleRoom: { findUnique: vi.fn(), update: vi.fn(), createMany: vi.fn() },
    battleAnswer: { findUnique: vi.fn(), create: vi.fn(), count: vi.fn() },
    roomMember: { update: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    userCard: { findMany: vi.fn(), findUnique: vi.fn() },
    user: { update: vi.fn(), findUnique: vi.fn() },
    auction: { findFirst: vi.fn() },
    roomInvite: { findUnique: vi.fn(), updateMany: vi.fn() },
    guildMember: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    guild: { update: vi.fn() },
  };
  return { prisma: { ...tx, $transaction: (run: (client: unknown) => unknown) => run(tx) } };
});

import { prisma } from '@/lib/prisma';
import {
  answerRound,
  answerTurn,
  createChallenge,
  acceptChallenge,
  answerInvite,
  clearQuizCache,
  createRoom,
  forfeitIdleTacticalDuel,
  getCachedQuiz,
  getRoom,
  getTacticalDuel,
  launchRoom,
  playTurn,
  tacticalDuelWasAbandoned,
} from './battles';
import { consumeDuelAllowance } from './duels';
import { loadTriviaQuizzes } from './trivia';
import { requestTriviaFor } from './trivia-on-demand';
import { snapshotBattleCard, type BattleCardSnapshotCard } from './battle-card-snapshots';
import { battleRoundPoints } from '../battles';

type ModelMock = Record<
  'findUnique' | 'findMany' | 'findFirst' | 'update' | 'create' | 'count' | 'createMany',
  ReturnType<typeof vi.fn>
>;
const mock = prisma as unknown as {
  $queryRaw: ReturnType<typeof vi.fn>;
  tacticalDuel: ModelMock;
  battleRoom: ModelMock;
  battleAnswer: ModelMock;
  roomMember: ModelMock;
  userCard: ModelMock;
  user: ModelMock;
  guildMember: ModelMock;
  auction: ModelMock;
  roomInvite: ModelMock;
};
const quiz = [{ id: 'q', prompt: 'Question', options: ['a', 'b', 'c', 'd'], answerIndex: 0 }];

function activeDuel() {
  return {
    id: 'duel',
    challengerId: 'a',
    opponentId: 'b',
    status: 'ACTIVE',
    challengerDeck: ['a1', 'a2', 'a3'],
    opponentDeck: ['b1', 'b2', 'b3'],
    challengerHp: 200,
    opponentHp: 200,
    challengerMaxHp: 400,
    opponentMaxHp: 400,
    turnUserId: 'a',
    usedCards: ['a1', 'a2', 'b1', 'b2', 'b3'],
    currentQuiz: quiz,
    currentAttack: { byUserId: 'a', userCardId: 'a3', atk: 80 },
  };
}

function cardData(
  id: string,
  overrides: Partial<BattleCardSnapshotCard> = {},
): BattleCardSnapshotCard {
  return {
    id: `card-${id}`,
    wikiTitle: `Article_${id}`,
    displayTitle: `Article ${id}`,
    snippet: `Short summary ${id}`,
    imageUrl: null,
    customImageUrl: null,
    rarity: 'COMMON',
    atk: 20,
    def: 30,
    pageviews: 100,
    categories: ['Test'],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  clearQuizCache();
  vi.mocked(loadTriviaQuizzes).mockResolvedValue(new Map());
  mock.userCard.findMany.mockResolvedValue([]);
  mock.tacticalDuel.findFirst.mockResolvedValue(null);
  mock.roomMember.findFirst.mockResolvedValue(null);
  mock.guildMember.findFirst.mockResolvedValue(null);
  mock.guildMember.findUnique.mockResolvedValue(null);
  mock.user.findUnique.mockResolvedValue({ id: 'b' });
  mock.auction.findFirst.mockResolvedValue(null);
  vi.mocked(consumeDuelAllowance).mockResolvedValue({
    allowed: true,
    used: 1,
    limit: 3,
    resetsAt: new Date(),
  });
});

describe('getCachedQuiz', () => {
  const quizCard = {
    id: 'card-x',
    displayTitle: 'Mount Everest',
    atk: 40,
    def: 50,
    pageviews: 1000,
    snippet: 'Highest mountain above sea level',
    categories: ['Mountains'],
    rarity: 'ULTRA_RARE' as const,
  };
  const cached = (id: string) => ({
    id: `trivia-${id}`,
    prompt: `Cached ${id}?`,
    options: ['w', 'x', 'y', 'z'] as [string, string, string, string],
    answerIndex: 2 as const,
  });

  it('asks cached trivia first and tops up with built questions', async () => {
    vi.mocked(loadTriviaQuizzes).mockResolvedValue(
      new Map([['card-x', [cached('1'), cached('2')]]]),
    );
    const result = await getCachedQuiz(quizCard, 4, Math.random, 'viewer');
    expect(loadTriviaQuizzes).toHaveBeenCalledWith(
      ['card-x'],
      4,
      expect.any(Function),
      'viewer',
      undefined,
    );
    expect(result.map((q) => q.id)).toEqual(['trivia-1', 'trivia-2', 'title-word', 'card-atk']);
  });

  it('falls back to built questions when no trivia is cached', async () => {
    const result = await getCachedQuiz(quizCard, 3);
    expect(result.map((q) => q.id)).toEqual(['title-word', 'card-atk', 'snippet-word']);
  });

  it('picks trivia fresh on every call so a card plays differently', async () => {
    vi.mocked(loadTriviaQuizzes)
      .mockResolvedValueOnce(new Map([['card-x', [cached('1'), cached('2')]]]))
      .mockResolvedValueOnce(new Map([['card-x', [cached('3'), cached('4')]]]));
    const first = await getCachedQuiz(quizCard, 2);
    const second = await getCachedQuiz(quizCard, 2);
    expect(loadTriviaQuizzes).toHaveBeenCalledTimes(2);
    expect(first.map((q) => q.id)).toEqual(['trivia-1', 'trivia-2']);
    expect(second.map((q) => q.id)).toEqual(['trivia-3', 'trivia-4']);
  });

  it('queues trivia for a played card that lacks it, but not when only warming', async () => {
    await getCachedQuiz(quizCard, 2);
    expect(requestTriviaFor).toHaveBeenCalledWith(['card-x']);
    vi.mocked(requestTriviaFor).mockClear();
    await getCachedQuiz(quizCard, 2, Math.random, null, { requestTrivia: false });
    expect(requestTriviaFor).not.toHaveBeenCalled();
  });

  it('caches only the built fallback quiz', async () => {
    const first = await getCachedQuiz(quizCard, 2, () => 0.1);
    const second = await getCachedQuiz(quizCard, 2, () => 0.9);
    expect(second).toEqual(first);
  });
});

describe('battle allowance validation', () => {
  it('blocks accepting a challenge when either deck is already fielded elsewhere', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      id: 'duel',
      challengerId: 'a',
      opponentId: 'b',
      status: 'CHALLENGED',
      challengerDeck: ['a1', 'a2', 'a3'],
    } as never);
    mock.tacticalDuel.findFirst.mockResolvedValue({ id: 'other-duel' } as never);

    expect(await acceptChallenge('b', 'duel', ['b1', 'b2', 'b3'], 3)).toEqual({
      kind: 'locked',
    });
    expect(mock.userCard.findMany).not.toHaveBeenCalled();
    expect(consumeDuelAllowance).not.toHaveBeenCalled();
  });

  it('retries room-code collisions using a conflict-safe insert', async () => {
    mock.userCard.findUnique.mockResolvedValue({ id: 'a1', userId: 'a', inAuction: false });
    mock.battleRoom.createMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    expect(await createRoom('a', 'a1', 3)).toMatchObject({ kind: 'ok' });
    expect(mock.battleRoom.createMany).toHaveBeenCalledTimes(2);
    expect(mock.battleRoom.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(mock.roomMember.create).toHaveBeenCalledTimes(1);
    expect(consumeDuelAllowance).toHaveBeenCalledTimes(1);
  });

  it('returns a controlled conflict after all room-code candidates collide', async () => {
    mock.userCard.findUnique.mockResolvedValue({ id: 'a1', userId: 'a', inAuction: false });
    mock.battleRoom.createMany.mockResolvedValue({ count: 0 });
    expect(await createRoom('a', 'a1', 3)).toEqual({ kind: 'locked' });
    expect(mock.battleRoom.createMany).toHaveBeenCalledTimes(5);
    expect(mock.roomMember.create).not.toHaveBeenCalled();
  });
  it('rechecks an invite declined while acceptance waited without spending allowance', async () => {
    mock.roomInvite.findUnique
      .mockResolvedValueOnce({ id: 'invite', roomId: 'room', inviteeId: 'a', status: 'PENDING' })
      .mockResolvedValueOnce({ status: 'DECLINED' });
    expect(await answerInvite('a', 'invite', true, 'a1', 3)).toEqual({ kind: 'not_pending' });
    expect(consumeDuelAllowance).not.toHaveBeenCalled();
  });
  it('does not spend an attempt on an unowned deck or a missing challenge', async () => {
    expect(await createChallenge('a', 'b', ['a1', 'a2', 'a3'], 3)).toEqual({ kind: 'not_owned' });
    mock.tacticalDuel.findUnique.mockResolvedValue(null);
    expect(await acceptChallenge('b', 'missing', ['b1', 'b2', 'b3'], 3)).toEqual({
      kind: 'not_found',
    });
    expect(consumeDuelAllowance).not.toHaveBeenCalled();
  });

  it('consumes allowance using the same transaction as a validated match creation', async () => {
    mock.userCard.findMany.mockResolvedValue(
      ['a1', 'a2', 'a3'].map((id) => ({ id, userId: 'a', inAuction: false })),
    );
    mock.tacticalDuel.create.mockResolvedValue({ id: 'duel' });
    expect(await createChallenge('a', 'b', ['a1', 'a2', 'a3'], 3)).toEqual({
      kind: 'ok',
      duelId: 'duel',
    });
    expect(consumeDuelAllowance).toHaveBeenCalledWith(
      'a',
      3,
      expect.objectContaining({ user: mock.user, tacticalDuel: mock.tacticalDuel }),
    );
  });
});

describe('group room launch', () => {
  it('refuses to launch after a ready member no longer owns their selected copy', async () => {
    mock.battleRoom.findUnique.mockResolvedValue({
      id: 'room',
      hostId: 'a',
      status: 'LOBBY',
      members: [
        { userId: 'a', userCardId: 'a1', ready: true },
        { userId: 'b', userCardId: 'b1', ready: true },
      ],
    } as never);
    mock.userCard.findMany.mockResolvedValue([
      { id: 'a1', userId: 'a', inAuction: false },
      { id: 'b1', userId: 'other', inAuction: false },
    ] as never);

    expect(await launchRoom('a', 'room')).toEqual({ kind: 'locked' });
    expect(mock.battleRoom.update).not.toHaveBeenCalled();
  });

  it('stores the launch-time metadata for every fielded group card', async () => {
    mock.battleRoom.findUnique.mockResolvedValue({
      id: 'room',
      hostId: 'a',
      status: 'LOBBY',
      members: [
        { userId: 'a', userCardId: 'a1', ready: true },
        { userId: 'b', userCardId: 'b1', ready: true },
      ],
    } as never);
    mock.userCard.findMany.mockResolvedValue([
      { id: 'a1', userId: 'a', inAuction: false, card: cardData('a1') },
      {
        id: 'b1',
        userId: 'b',
        inAuction: false,
        card: cardData('b1', { rarity: 'LEGENDARY', atk: 91, def: 84 }),
      },
    ] as never);
    mock.userCard.findUnique.mockImplementation(async ({ where }) =>
      where.id === 'a1' ? { card: cardData('a1') } : { card: cardData('b1') },
    );

    expect(await launchRoom('a', 'room', () => 0)).toMatchObject({ kind: 'ok', rounds: 2 });
    const update = mock.battleRoom.update.mock.calls[0]?.[0] as {
      data: { cardSnapshots: unknown };
    };
    expect(update.data.cardSnapshots).toEqual(
      expect.arrayContaining([
        {
          userCardId: 'a1',
          card: expect.objectContaining({ displayTitle: 'Article a1', rarity: 'COMMON' }),
        },
        {
          userCardId: 'b1',
          card: expect.objectContaining({
            displayTitle: 'Article b1',
            rarity: 'LEGENDARY',
            atk: 91,
          }),
        },
      ]),
    );
  });
});

describe('battle metadata snapshots', () => {
  it('renders tactical decks from snapshots without reading mutable card rows', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      id: 'duel',
      status: 'ACTIVE',
      challengerId: 'a',
      opponentId: 'b',
      challengerDeck: ['a1', 'a2', 'a3'],
      opponentDeck: ['b1', 'b2', 'b3'],
      challengerCards: ['a1', 'a2', 'a3'].map((id) =>
        snapshotBattleCard(id, cardData(id, { atk: 30 })),
      ),
      opponentCards: ['b1', 'b2', 'b3'].map((id) =>
        snapshotBattleCard(id, cardData(id, { rarity: 'LEGENDARY', atk: 90 })),
      ),
      challengerHp: 90,
      opponentHp: 90,
      challengerMaxHp: 90,
      opponentMaxHp: 90,
      turnUserId: 'a',
      usedCards: [],
      winnerId: null,
      currentQuiz: null,
      currentAttack: null,
      resolvedAt: null,
      challenger: { id: 'a', username: 'A' },
      opponent: { id: 'b', username: 'B' },
    } as never);

    const result = await getTacticalDuel('duel', 'a');
    expect(result).toMatchObject({
      view: {
        challengerDeck: [
          { userCardId: 'a1', atk: 30 },
          { userCardId: 'a2', atk: 30 },
          { userCardId: 'a3', atk: 30 },
        ],
        opponentDeck: [
          { userCardId: 'b1', rarity: 'LEGENDARY', atk: 90 },
          { userCardId: 'b2', rarity: 'LEGENDARY', atk: 90 },
          { userCardId: 'b3', rarity: 'LEGENDARY', atk: 90 },
        ],
      },
    });
    expect(mock.userCard.findMany).not.toHaveBeenCalled();
  });

  it('renders group room cards from snapshots without reading mutable card rows', async () => {
    mock.battleRoom.findUnique.mockResolvedValue({
      id: 'room',
      code: 'ROOM',
      status: 'LOBBY',
      hostId: 'a',
      cardOrder: [],
      roundIndex: 0,
      currentQuiz: null,
      cardSnapshots: [
        snapshotBattleCard('a1', cardData('a1', { atk: 30 })),
        snapshotBattleCard('b1', cardData('b1', { rarity: 'LEGENDARY', atk: 90 })),
      ],
      members: [
        {
          userId: 'a',
          ready: true,
          score: 0,
          userCardId: 'a1',
          user: { id: 'a', username: 'A' },
        },
        {
          userId: 'b',
          ready: true,
          score: 0,
          userCardId: 'b1',
          user: { id: 'b', username: 'B' },
        },
      ],
    } as never);

    const result = await getRoom('room', null);
    expect(result).toMatchObject({
      view: {
        members: [
          { card: { userCardId: 'a1', atk: 30 } },
          { card: { userCardId: 'b1', rarity: 'LEGENDARY', atk: 90 } },
        ],
      },
    });
    expect(mock.userCard.findMany).not.toHaveBeenCalled();
    expect(mock.roomInvite.findUnique).not.toHaveBeenCalled();
  });

  it('freezes both tactical decks when a challenged duel is accepted', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      id: 'duel',
      challengerId: 'a',
      opponentId: 'b',
      status: 'CHALLENGED',
      challengerDeck: ['a1', 'a2', 'a3'],
    } as never);
    mock.userCard.findMany.mockImplementation(async ({ where }) => {
      const ids = where.id.in as string[];
      return ids.map((id) => ({
        id,
        userId: id.startsWith('a') ? 'a' : 'b',
        inAuction: false,
        card: cardData(id, id === 'b1' ? { rarity: 'LEGENDARY', atk: 92 } : {}),
      }));
    });

    expect(await acceptChallenge('b', 'duel', ['b1', 'b2', 'b3'], 3)).toMatchObject({
      kind: 'ok',
    });
    const update = mock.tacticalDuel.update.mock.calls[0]?.[0] as {
      data: { challengerCards: unknown[]; opponentCards: unknown[] };
    };
    expect(update.data.challengerCards).toHaveLength(3);
    expect(update.data.opponentCards[0]).toMatchObject({
      userCardId: 'b1',
      card: { rarity: 'LEGENDARY', atk: 92 },
    });
  });

  it('uses the accepted tactical snapshot even if the live article stats later change', async () => {
    const snapshot = snapshotBattleCard(
      'a3',
      cardData('a3', { atk: 11, def: 17, rarity: 'COMMON' }),
    );
    mock.tacticalDuel.findUnique.mockResolvedValue({
      ...activeDuel(),
      currentQuiz: null,
      challengerCards: [snapshot],
      opponentCards: [],
    } as never);
    mock.userCard.findUnique.mockResolvedValue({
      id: 'a3',
      userId: 'a',
      inAuction: false,
      card: cardData('a3', { atk: 900, def: 900, rarity: 'LEGENDARY' }),
    } as never);

    const result = await playTurn('a', 'duel', 'a3');
    expect(result).toMatchObject({
      kind: 'ok',
      turn: { attackCard: { atk: 11, def: 17, rarity: 'COMMON' }, questionCount: 1 },
    });
    expect(mock.tacticalDuel.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ currentAttack: expect.objectContaining({ atk: 11 }) }),
      }),
    );
  });

  it('scores a group round with the stored rarity instead of refreshed card metadata', async () => {
    const snapshot = snapshotBattleCard('a1', cardData('a1', { rarity: 'LEGENDARY' }));
    mock.battleRoom.findUnique.mockResolvedValue({
      id: 'room',
      status: 'ACTIVE',
      cardOrder: ['a1'],
      roundIndex: 0,
      currentQuiz: quiz,
      cardSnapshots: [snapshot],
      members: [{ userId: 'a', userCardId: 'a1', score: 0 }],
    } as never);
    mock.battleAnswer.findUnique.mockResolvedValue(null);
    mock.battleAnswer.count.mockResolvedValue(1);
    mock.roomMember.update.mockResolvedValue({ score: 100 } as never);
    mock.roomMember.findMany.mockResolvedValue([{ userId: 'a', score: 100 }] as never);

    const result = await answerRound('a', 'room', [0], 0);
    expect(result).toMatchObject({ kind: 'ok', points: battleRoundPoints(1, 'LEGENDARY') });
    expect(mock.userCard.findUnique).not.toHaveBeenCalled();
  });
});

describe('tactical answer settlement', () => {
  it('locks before reading and refuses a completed-match replay without paying again', async () => {
    // Mock state transitions model the transaction contract; this is not a
    // substitute for exercising Postgres row-lock behavior in integration.
    const duel = activeDuel();
    mock.tacticalDuel.findUnique.mockImplementation(async () => ({ ...duel }) as never);
    mock.tacticalDuel.update.mockImplementation(async ({ data }) => {
      Object.assign(duel, data);
      return duel as never;
    });

    const result = await answerTurn('b', 'duel', [1], 'a3');
    expect(result).toMatchObject({ kind: 'ok', turn: { damage: 80, over: true } });
    expect(mock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mock.tacticalDuel.findUnique.mock.invocationCallOrder[0]!,
    );
    expect(mock.user.update).toHaveBeenCalledTimes(2);
    expect(await answerTurn('b', 'duel', [1], 'a3')).toEqual({ kind: 'not_active' });
    expect(mock.user.update).toHaveBeenCalledTimes(2);
  });

  it('grades the fraction of wrong answers and uses snapshotted HP for the result', async () => {
    const duel = activeDuel();
    mock.tacticalDuel.findUnique.mockResolvedValue({
      ...duel,
      challengerHp: 100,
      challengerMaxHp: 100,
      opponentHp: 200,
      opponentMaxHp: 1000,
      currentQuiz: [...quiz, { ...quiz[0], id: 'q2' }],
    } as never);
    const result = await answerTurn('b', 'duel', [0, 1], 'a3');
    expect(result).toMatchObject({
      kind: 'ok',
      turn: { damage: 40, opponentHp: 160, winnerSide: 'challenger' },
    });
  });

  it('does not grade or pay an attacker answering their own quiz', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue(activeDuel() as never);
    expect(await answerTurn('a', 'duel', [0], 'a3')).toEqual({ kind: 'not_defender' });
    expect(mock.user.update).not.toHaveBeenCalled();
    expect(mock.tacticalDuel.update).not.toHaveBeenCalled();
  });

  it('rejects an old attack submission before grading the new attack', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue(activeDuel());
    expect(await answerTurn('b', 'duel', [0], 'a1')).toEqual({ kind: 'stale_turn' });
    expect(mock.user.update).not.toHaveBeenCalled();
    expect(mock.tacticalDuel.update).not.toHaveBeenCalled();
  });
});

describe('abandoned tactical duels', () => {
  const longAgo = () => new Date(Date.now() - 25 * 60 * 60 * 1000);

  it('forfeits the defender who left an attack unanswered for a day', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({ ...activeDuel(), updatedAt: longAgo() });
    expect(await answerTurn('b', 'duel', [0], 'a3')).toEqual({ kind: 'not_active' });
    expect(mock.tacticalDuel.update).toHaveBeenCalledWith({
      where: { id: 'duel' },
      data: expect.objectContaining({ status: 'COMPLETED', winnerId: 'a' }),
    });
    // A forfeit pays no WikiCoins.
    expect(mock.user.update).not.toHaveBeenCalled();
  });

  it('forfeits the player who held the turn without attacking', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      ...activeDuel(),
      currentQuiz: null,
      currentAttack: null,
      turnUserId: 'b',
      updatedAt: longAgo(),
    });
    expect(await playTurn('b', 'duel', 'b3')).toEqual({ kind: 'not_active' });
    expect(mock.tacticalDuel.update).toHaveBeenCalledWith({
      where: { id: 'duel' },
      data: expect.objectContaining({ status: 'COMPLETED', winnerId: 'a' }),
    });
  });

  it('leaves a duel with a recent move alone', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({ ...activeDuel(), updatedAt: new Date() });
    expect(await forfeitIdleTacticalDuel('duel')).toBe(false);
    expect(mock.tacticalDuel.update).not.toHaveBeenCalled();
  });

  it('ends as a draw when nobody has played a card yet', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      ...activeDuel(),
      usedCards: [],
      currentQuiz: null,
      currentAttack: null,
      turnUserId: 'a',
      updatedAt: longAgo(),
    });
    expect(await forfeitIdleTacticalDuel('duel')).toBe(true);
    expect(mock.tacticalDuel.update).toHaveBeenCalledWith({
      where: { id: 'duel' },
      data: expect.objectContaining({ status: 'COMPLETED', winnerId: null }),
    });
    expect(mock.user.update).not.toHaveBeenCalled();
  });

  it('ends as a draw when the duel could not start properly', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      ...activeDuel(),
      usedCards: ['a1'],
      opponentDeck: [],
      currentQuiz: null,
      currentAttack: null,
      turnUserId: null,
      updatedAt: longAgo(),
    });
    expect(await forfeitIdleTacticalDuel('duel')).toBe(true);
    expect(mock.tacticalDuel.update).toHaveBeenCalledWith({
      where: { id: 'duel' },
      data: expect.objectContaining({ winnerId: null }),
    });
  });

  it('still forfeits a defender who never answered the first attack', async () => {
    mock.tacticalDuel.findUnique.mockResolvedValue({
      ...activeDuel(),
      usedCards: [],
      updatedAt: longAgo(),
    });
    expect(await forfeitIdleTacticalDuel('duel')).toBe(true);
    expect(mock.tacticalDuel.update).toHaveBeenCalledWith({
      where: { id: 'duel' },
      data: expect.objectContaining({ winnerId: 'a' }),
    });
  });

  it('tells an abandoned duel apart from a normal finish', () => {
    const base = {
      status: 'COMPLETED',
      challengerHp: 50,
      opponentHp: 40,
      challengerDeck: ['a1', 'a2', 'a3'],
      opponentDeck: ['b1', 'b2', 'b3'],
    };
    expect(tacticalDuelWasAbandoned({ ...base, usedCards: [] })).toBe(true);
    expect(tacticalDuelWasAbandoned({ ...base, usedCards: ['a1', 'b1'] })).toBe(true);
    expect(
      tacticalDuelWasAbandoned({ ...base, usedCards: ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'] }),
    ).toBe(false);
    expect(tacticalDuelWasAbandoned({ ...base, opponentHp: 0, usedCards: ['a1'] })).toBe(false);
    expect(tacticalDuelWasAbandoned({ ...base, status: 'ACTIVE', usedCards: [] })).toBe(false);
  });

  it('closes an idle duel only once', async () => {
    mock.tacticalDuel.findUnique
      .mockResolvedValueOnce({ ...activeDuel(), updatedAt: longAgo() })
      .mockResolvedValueOnce({ ...activeDuel(), status: 'COMPLETED', updatedAt: new Date() });
    expect(await forfeitIdleTacticalDuel('duel')).toBe(true);
    expect(await forfeitIdleTacticalDuel('duel')).toBe(false);
    expect(mock.tacticalDuel.update).toHaveBeenCalledTimes(1);
  });
});

describe('group round advancement', () => {
  it('locks the room before checking answers and completes/pays the final round once', async () => {
    const room = {
      id: 'room',
      status: 'ACTIVE',
      cardOrder: ['a1'],
      roundIndex: 0,
      currentQuiz: quiz,
      members: [{ userId: 'a', userCardId: 'a1', score: 0 }],
    };
    mock.battleRoom.findUnique.mockImplementation(async () => ({ ...room }) as never);
    mock.battleRoom.update.mockImplementation(async ({ data }) => {
      Object.assign(room, data);
      return room as never;
    });
    mock.battleAnswer.findUnique.mockResolvedValue(null);
    mock.battleAnswer.count.mockResolvedValue(1);
    mock.userCard.findUnique.mockResolvedValue({ card: { rarity: 'COMMON' } } as never);
    mock.roomMember.update.mockResolvedValue({ score: 10 } as never);
    mock.roomMember.findMany.mockResolvedValue([{ userId: 'a', score: 10 }] as never);

    expect(await answerRound('a', 'room', [0], 0)).toMatchObject({
      kind: 'ok',
      advanced: true,
      completed: true,
      points: 10,
    });
    expect(mock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mock.battleRoom.findUnique.mock.invocationCallOrder[0]!,
    );
    expect(mock.user.update).toHaveBeenCalledTimes(1);
    // Regression: a completed group battle must feed the weekly players
    // board the same way a tactical duel win does, not just the coin purse
    // and guild monthly points. The room lock is one $queryRaw call;
    // recordGuildActivity's guild/player activity inserts are two more.
    expect(mock.$queryRaw).toHaveBeenCalledTimes(3);
    expect(await answerRound('a', 'room', [0], 0)).toEqual({ kind: 'not_active' });
    expect(mock.user.update).toHaveBeenCalledTimes(1);
  });

  it('rejects a previous round retry before writing any answer or points', async () => {
    mock.battleRoom.findUnique.mockResolvedValue({
      id: 'room',
      status: 'ACTIVE',
      cardOrder: ['a1', 'b1'],
      roundIndex: 1,
      currentQuiz: quiz,
      members: [{ userId: 'a', userCardId: 'a1', score: 10 }],
    });
    expect(await answerRound('a', 'room', [0], 0)).toEqual({ kind: 'stale_round' });
    expect(mock.battleAnswer.create).not.toHaveBeenCalled();
    expect(mock.roomMember.update).not.toHaveBeenCalled();
  });
});
