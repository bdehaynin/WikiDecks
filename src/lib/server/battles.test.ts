import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('./guilds', () => ({ awardBattlePoints: vi.fn(async () => ({})) }));
vi.mock('./duels', () => ({ consumeDuelAllowance: vi.fn() }));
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
  createRoom,
  launchRoom,
} from './battles';
import { consumeDuelAllowance } from './duels';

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

beforeEach(() => {
  vi.clearAllMocks();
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
