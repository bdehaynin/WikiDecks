/** What a player reads after each way a counter-offer can end, and who hears about it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { pushTradeOffer } from '@/lib/server/friend-push';
import { notePlayed } from '@/lib/server/note-played';
import { counterTrade } from '@/lib/server/trades';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/trades', () => ({ counterTrade: vi.fn() }));
vi.mock('@/lib/server/friend-push', () => ({ pushTradeOffer: vi.fn() }));
vi.mock('@/lib/server/note-played', () => ({ notePlayed: vi.fn() }));

const OFFER = {
  tradeId: 't-1',
  receiverId: 'u-2',
  senderCardIds: ['c-1'],
  receiverCardIds: ['c-9'],
};
const counter = (body: unknown = OFFER) =>
  POST(
    new Request('http://localhost/api/trades/counter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u-1');
});

describe('POST /api/trades/counter', () => {
  it('requires sign-in', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await counter()).status).toBe(401);
    expect(counterTrade).not.toHaveBeenCalled();
  });

  it.each([
    ['tradeId is required', { ...OFFER, tradeId: 7 }],
    ['at least one side', { ...OFFER, senderCardIds: [], receiverCardIds: [] }],
    ['both sides', { ...OFFER, receiverCardIds: ['c-1'] }],
    ['280 characters', { ...OFFER, senderNote: 'x'.repeat(281) }],
    ['whole non-negative', { ...OFFER, senderCoins: -5 }],
    ['whole non-negative', { ...OFFER, receiverCoins: 1.5 }],
  ])('refuses an unclear offer: %s', async (reason, body) => {
    const response = await counter(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain(reason);
    expect(counterTrade).not.toHaveBeenCalled();
  });

  it('sends the new offer and rings the friend who made the first one', async () => {
    vi.mocked(counterTrade).mockResolvedValue({ kind: 'ok', trade: { id: 't-2' } } as never);
    expect((await counter()).status).toBe(201);
    expect(pushTradeOffer).toHaveBeenCalledExactlyOnceWith('t-2');
    expect(notePlayed).toHaveBeenCalledWith('u-1');
  });

  it.each([
    [{ kind: 'not_found' }, 404, 'Trade not found'],
    [{ kind: 'not_pending' }, 410, 'already settled'],
    [{ kind: 'forbidden' }, 403, 'Only the receiver'],
    [{ kind: 'receiver_not_found' }, 404, 'Player not found'],
    [{ kind: 'unavailable', username: 'Pal' }, 403, 'Pal is not available'],
    [{ kind: 'not_friends', username: 'Pal' }, 403, 'Pal is not one'],
    [{ kind: 'self_trade' }, 400, 'yourself'],
    [{ kind: 'not_owned', side: 'SENDER' }, 409, 'You no longer own'],
    [{ kind: 'not_owned', side: 'RECEIVER' }, 409, 'They no longer own'],
    [{ kind: 'locked' }, 409, 'in an auction'],
    [{ kind: 'favorite', side: 'SENDER' }, 409, 'Remove it from your favorites'],
    // Their favorites are theirs to know.
    [{ kind: 'favorite', side: 'RECEIVER' }, 409, 'not available for trade'],
    [{ kind: 'too_many_pending', scope: 'player', username: 'Pal' }, 429, 'waiting for Pal'],
    [{ kind: 'too_many_pending', scope: 'total' }, 429, 'waiting for an answer'],
    [{ kind: 'already_offered', username: 'Pal' }, 409, 'already waiting for Pal'],
    [{ kind: 'insufficient_funds' }, 409, 'cannot cover'],
  ])('explains %j and rings nobody', async (result, status, words) => {
    vi.mocked(counterTrade).mockResolvedValue(result as never);
    const response = await counter();
    expect(response.status).toBe(status);
    expect((await response.json()).error).toContain(words);
    expect(pushTradeOffer).not.toHaveBeenCalled();
    expect(notePlayed).not.toHaveBeenCalled();
  });

  it('asks for a moment when the same cards are moving in another trade', async () => {
    vi.mocked(counterTrade).mockRejectedValue({ code: 'P2034' });
    const response = await counter();
    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('BUSY');
  });
});
