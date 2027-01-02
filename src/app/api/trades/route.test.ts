/**
 * app/api/trades/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for trade proposals, answers and counter-offers: coin-stake
 * validation, funds mapping, and the counter guards (receiver-only, same
 * partner, settled originals rejected).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { counterTrade, createTrade, respondTrade } from '@/lib/server/trades';
import { POST as create } from './create/route';
import { POST as respond } from './respond/route';
import { POST as counter } from './counter/route';

vi.mock('@/lib/server/bots', () => ({ botRespondToTrade: vi.fn(async () => null) }));
vi.mock('@/lib/server/friend-push', () => ({ pushTradeOffer: vi.fn(), pushTradeAnswer: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/trades', () => ({
  counterTrade: vi.fn(),
  createTrade: vi.fn(),
  respondTrade: vi.fn(),
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCreate = vi.mocked(createTrade);
const mockedRespond = vi.mocked(respondTrade);
const mockedCounter = vi.mocked(counterTrade);

function post(path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const PROPOSAL = {
  receiverId: 'u-pal',
  senderCardIds: ['copy-a'],
  receiverCardIds: ['copy-b'],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue('u-me');
});

describe('POST /api/trades/create', () => {
  it('forwards coin stakes to the engine', async () => {
    mockedCreate.mockResolvedValue({ kind: 'ok', trade: { id: 't-1' } });
    const res = await create(
      post('/api/trades/create', { ...PROPOSAL, senderCoins: 120, receiverCoins: 5 }),
    );
    expect(res.status).toBe(201);
    expect(mockedCreate).toHaveBeenCalledWith(
      'u-me',
      expect.objectContaining({ senderCoins: 120, receiverCoins: 5 }),
    );
  });

  it('rejects malformed coin stakes and uncovered senders', async () => {
    const bad = await create(post('/api/trades/create', { ...PROPOSAL, senderCoins: -5 }));
    expect(bad.status).toBe(400);
    mockedCreate.mockResolvedValue({ kind: 'insufficient_funds', side: 'SENDER' });
    const broke = await create(post('/api/trades/create', PROPOSAL));
    expect(broke.status).toBe(409);
    expect((await broke.json()) as { code?: string }).toMatchObject({
      code: 'INSUFFICIENT_FUNDS',
    });
  });
});

describe('POST /api/trades/respond', () => {
  it('maps short funds on acceptance to a 409', async () => {
    mockedRespond.mockResolvedValue({ kind: 'insufficient_funds', side: 'RECEIVER' });
    const res = await respond(post('/api/trades/respond', { tradeId: 't-1', action: 'ACCEPT' }));
    expect(res.status).toBe(409);
  });
});

describe('POST /api/trades/counter', () => {
  const COUNTER = { tradeId: 't-1', ...PROPOSAL };

  it('requires sign-in and a tradeId', async () => {
    mockedUserId.mockResolvedValue(null);
    expect((await counter(post('/api/trades/counter', COUNTER))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-me');
    expect((await counter(post('/api/trades/counter', PROPOSAL))).status).toBe(400);
  });

  it('creates the swapped trade and rejects misuse', async () => {
    mockedCounter.mockResolvedValue({ kind: 'ok', trade: { id: 't-2' } });
    const res = await counter(post('/api/trades/counter', COUNTER));
    expect(res.status).toBe(201);
    expect(mockedCounter).toHaveBeenCalledWith(
      'u-me',
      't-1',
      expect.objectContaining({ receiverId: 'u-pal' }),
    );

    mockedCounter.mockResolvedValue({ kind: 'forbidden' });
    expect((await counter(post('/api/trades/counter', COUNTER))).status).toBe(403);
    mockedCounter.mockResolvedValue({ kind: 'not_pending' });
    expect((await counter(post('/api/trades/counter', COUNTER))).status).toBe(410);
  });
});
