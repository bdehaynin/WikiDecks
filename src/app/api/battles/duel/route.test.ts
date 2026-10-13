/**
 * app/api/battles/duel/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for tactical duels: auth, validation and engine outcome
 * mapping across create/accept/turn/answer. The engine is mocked -
 * HP math, grading and win conditions live in `lib/battles.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { acceptChallenge, answerTurn, createChallenge, playTurn } from '@/lib/server/battles';
import { POST as create } from './create/route';
import { POST as accept } from './accept/route';
import { POST as turn } from './turn/route';
import { POST as answer } from './answer/route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/battles', () => ({
  battleLimitFor: vi.fn(async () => 3),
  createChallenge: vi.fn(),
  acceptChallenge: vi.fn(),
  playTurn: vi.fn(),
  answerTurn: vi.fn(),
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCreate = vi.mocked(createChallenge);
const mockedAccept = vi.mocked(acceptChallenge);
const mockedTurn = vi.mocked(playTurn);
const mockedAnswer = vi.mocked(answerTurn);

function post(path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/battles/duel/create', () => {
  it('requires sign-in and an opponent', async () => {
    expect((await create(post('/api/battles/duel/create', {}))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await create(post('/api/battles/duel/create', { deckIds: [] }))).status).toBe(400);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('creates at 201 and maps engine outcomes', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCreate.mockResolvedValue({ kind: 'ok', duelId: 'd-1' });
    const res = await create(
      post('/api/battles/duel/create', { opponentId: 'u-2', deckIds: ['a', 'b', 'c'] }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ duelId: 'd-1' });

    mockedCreate.mockResolvedValue({ kind: 'self_challenge' });
    expect(
      (await create(post('/api/battles/duel/create', { opponentId: 'u-1', deckIds: [] }))).status,
    ).toBe(400);
    mockedCreate.mockResolvedValue({ kind: 'allowance_exhausted', used: 3, limit: 3 });
    expect(
      (await create(post('/api/battles/duel/create', { opponentId: 'u-2', deckIds: [] }))).status,
    ).toBe(429);
  });
});

describe('POST /api/battles/duel/accept', () => {
  it('accepts at 200 with both HP pools', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedAccept.mockResolvedValue({
      kind: 'ok',
      duelId: 'd-1',
      challengerHp: 300,
      opponentHp: 280,
      turnUserId: 'u-2',
    });
    const res = await accept(
      post('/api/battles/duel/accept', { duelId: 'd-1', deckIds: ['a', 'b', 'c'] }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(
      expect.objectContaining({ challengerHp: 300, opponentHp: 280, turnUserId: 'u-2' }),
    );
  });

  it('maps not_opponent to 403 and spent challenges to 410', async () => {
    mockedUserId.mockResolvedValue('u-9');
    mockedAccept.mockResolvedValue({ kind: 'not_opponent' });
    expect(
      (await accept(post('/api/battles/duel/accept', { duelId: 'd-1', deckIds: [] }))).status,
    ).toBe(403);
    mockedAccept.mockResolvedValue({ kind: 'not_challenged' });
    expect(
      (await accept(post('/api/battles/duel/accept', { duelId: 'd-1', deckIds: [] }))).status,
    ).toBe(410);
  });
});

describe('POST /api/battles/duel/turn', () => {
  it('issues the quiz at 200', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedTurn.mockResolvedValue({
      kind: 'ok',
      duelId: 'd-1',
      turn: {
        attackUserCardId: 'c-1',
        attackCard: {
          userCardId: 'c-1',
          cardId: 'card-1',
          displayTitle: 'Ada',
          imageUrl: null,
          rarity: 'RARE',
          rarityLabel: 'Rare',
          atk: 80,
          def: 60,
          power: 165,
        },
        defenderHp: 200,
        questions: [],
        questionCount: 3,
      },
    });
    const res = await turn(post('/api/battles/duel/turn', { duelId: 'd-1', userCardId: 'c-1' }));
    expect(res.status).toBe(200);
  });

  it('maps turn order violations', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedTurn.mockResolvedValue({ kind: 'not_your_turn' });
    expect(
      (await turn(post('/api/battles/duel/turn', { duelId: 'd-1', userCardId: 'c-1' }))).status,
    ).toBe(409);
    mockedTurn.mockResolvedValue({ kind: 'already_used' });
    expect(
      (await turn(post('/api/battles/duel/turn', { duelId: 'd-1', userCardId: 'c-1' }))).status,
    ).toBe(409);
  });
});

describe('POST /api/battles/duel/answer', () => {
  it('grades at 200 with damage and HP', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedAnswer.mockResolvedValue({
      kind: 'ok',
      duelId: 'd-1',
      turn: {
        correct: 2,
        wrong: 1,
        damage: 80,
        challengerHp: 300,
        opponentHp: 120,
        over: false,
        winnerId: null,
        winnerSide: null,
        challengerCoins: 0,
        opponentCoins: 0,
      },
    });
    const res = await answer(
      post('/api/battles/duel/answer', {
        duelId: 'd-1',
        attackUserCardId: 'c-1',
        answers: [0, 1, 2],
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(expect.objectContaining({ duelId: 'd-1' }));
  });

  it('rejects attacker answers and malformed bodies', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedAnswer.mockResolvedValue({ kind: 'not_defender' });
    expect(
      (
        await answer(
          post('/api/battles/duel/answer', {
            duelId: 'd-1',
            attackUserCardId: 'c-1',
            answers: [0],
          }),
        )
      ).status,
    ).toBe(403);
    mockedAnswer.mockResolvedValue({ kind: 'bad_answers' });
    expect(
      (
        await answer(
          post('/api/battles/duel/answer', {
            duelId: 'd-1',
            attackUserCardId: 'c-1',
            answers: [0],
          }),
        )
      ).status,
    ).toBe(400);
  });

  it('requires the displayed attack and maps a delayed submission to a conflict', async () => {
    mockedUserId.mockResolvedValue('u-2');
    expect(
      (await answer(post('/api/battles/duel/answer', { duelId: 'd-1', answers: [0] }))).status,
    ).toBe(400);
    expect(mockedAnswer).not.toHaveBeenCalled();
    mockedAnswer.mockResolvedValue({ kind: 'stale_turn' });
    const stale = await answer(
      post('/api/battles/duel/answer', { duelId: 'd-1', attackUserCardId: 'c-1', answers: [0] }),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'STALE_TURN' });
  });
});
