/**
 * app/api/battles/room/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for group battles: auth, code validation and engine outcome
 * mapping across create/join/launch/answer. The engine is mocked - room
 * codes, scoring and payouts live in `lib/battles.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { answerRound, createRoom, joinRoom, launchRoom } from '@/lib/server/battles';
import { POST as create } from './create/route';
import { POST as join } from './join/route';
import { POST as launch } from './launch/route';
import { POST as answer } from './answer/route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/battles', () => ({
  battleLimitFor: vi.fn(async () => 3),
  createRoom: vi.fn(),
  joinRoom: vi.fn(),
  launchRoom: vi.fn(),
  answerRound: vi.fn(),
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCreate = vi.mocked(createRoom);
const mockedJoin = vi.mocked(joinRoom);
const mockedLaunch = vi.mocked(launchRoom);
const mockedAnswer = vi.mocked(answerRound);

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

describe('POST /api/battles/room/create', () => {
  it('requires sign-in and a fielded copy', async () => {
    expect((await create(post('/api/battles/room/create', {}))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await create(post('/api/battles/room/create', {}))).status).toBe(400);
  });

  it('opens a lobby at 201 with its code', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCreate.mockResolvedValue({ kind: 'ok', roomId: 'r-1', code: 'WK-89A2' });
    const res = await create(post('/api/battles/room/create', { userCardId: 'c-1' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ roomId: 'r-1', code: 'WK-89A2' });
  });
});

describe('POST /api/battles/room/join', () => {
  it('rejects malformed codes before touching the engine', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect(
      (await join(post('/api/battles/room/join', { code: 'nope', userCardId: 'c-1' }))).status,
    ).toBe(400);
    expect(mockedJoin).not.toHaveBeenCalled();
  });

  it('seats at 200 and maps lobby states', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedJoin.mockResolvedValue({ kind: 'ok', roomId: 'r-1' });
    const res = await join(post('/api/battles/room/join', { code: 'wk-89a2', userCardId: 'c-9' }));
    expect(res.status).toBe(200);
    expect(mockedJoin).toHaveBeenCalledWith('u-2', 'WK-89A2', 'c-9', expect.any(Number));

    mockedJoin.mockResolvedValue({ kind: 'full' });
    expect(
      (await join(post('/api/battles/room/join', { code: 'WK-89A2', userCardId: 'c-9' }))).status,
    ).toBe(409);
    mockedJoin.mockResolvedValue({ kind: 'not_found' });
    expect(
      (await join(post('/api/battles/room/join', { code: 'WK-0000', userCardId: 'c-9' }))).status,
    ).toBe(404);
  });
});

describe('POST /api/battles/room/launch', () => {
  it('launches at 200 and gates readiness', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedLaunch.mockResolvedValue({ kind: 'ok', roomId: 'r-1', rounds: 4 });
    const res = await launch(post('/api/battles/room/launch', { roomId: 'r-1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ roomId: 'r-1', rounds: 4 });

    mockedLaunch.mockResolvedValue({ kind: 'not_ready' });
    expect((await launch(post('/api/battles/room/launch', { roomId: 'r-1' }))).status).toBe(409);
    mockedLaunch.mockResolvedValue({ kind: 'forbidden' });
    expect((await launch(post('/api/battles/room/launch', { roomId: 'r-1' }))).status).toBe(403);
  });
});

describe('POST /api/battles/room/answer', () => {
  it('scores at 200 with advancement flags', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedAnswer.mockResolvedValue({
      kind: 'ok',
      roomId: 'r-1',
      correct: 3,
      points: 90,
      score: 90,
      advanced: false,
      completed: false,
    });
    const res = await answer(
      post('/api/battles/room/answer', { roomId: 'r-1', roundIndex: 0, answers: [0, 1, 2] }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(
      expect.objectContaining({ correct: 3, points: 90, completed: false }),
    );
  });

  it('rejects double answers at 409', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedAnswer.mockResolvedValue({ kind: 'already_answered' });
    expect(
      (
        await answer(
          post('/api/battles/room/answer', { roomId: 'r-1', roundIndex: 0, answers: [0] }),
        )
      ).status,
    ).toBe(409);
  });

  it('requires the displayed round and maps a delayed submission to a conflict', async () => {
    mockedUserId.mockResolvedValue('u-2');
    const missing = await answer(post('/api/battles/room/answer', { roomId: 'r-1', answers: [0] }));
    expect(missing.status).toBe(400);
    expect(mockedAnswer).not.toHaveBeenCalled();
    mockedAnswer.mockResolvedValue({ kind: 'stale_round' });
    const stale = await answer(
      post('/api/battles/room/answer', { roomId: 'r-1', roundIndex: 0, answers: [0] }),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'STALE_ROUND' });
    expect(mockedAnswer).toHaveBeenCalledWith('u-2', 'r-1', [0], 0);
  });
});
