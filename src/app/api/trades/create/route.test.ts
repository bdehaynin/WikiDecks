/**
 * app/api/trades/create/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for proposing a trade: auth.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { botRespondToTrade } from '@/lib/server/bots';
import { pushTradeOffer } from '@/lib/server/friend-push';
import { createTrade } from '@/lib/server/trades';
import { POST } from './route';

vi.mock('@/lib/server/bots', () => ({ botRespondToTrade: vi.fn(async () => null) }));
vi.mock('@/lib/server/friend-push', () => ({ pushTradeOffer: vi.fn() }));
vi.mock('@/lib/server/note-played', () => ({ notePlayed: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/trades', () => ({ createTrade: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);

function post(body: unknown): Request {
  return new Request('http://localhost/api/trades/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const PROPOSAL = { receiverId: 'u-2', senderCardIds: ['c-1'], receiverCardIds: ['c-9'] };

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/trades/create', () => {
  it('requires sign-in', async () => {
    expect((await POST(post(PROPOSAL))).status).toBe(401);
  });

  it('asks the player to wait when too many of their offers are pending', async () => {
    mockedUserId.mockResolvedValue('u-1');
    vi.mocked(createTrade).mockResolvedValue({
      kind: 'too_many_pending',
      scope: 'player',
      username: 'Pal',
    });
    const response = await POST(post(PROPOSAL));
    expect(response.status).toBe(429);
    const body = (await response.json()) as { error: string; code: string };
    expect(body.code).toBe('TOO_MANY_PENDING');
    expect(body.error).toMatch(/3 offers waiting for Pal/);
  });

  it('rings the other player, unless the game answered for them already', async () => {
    mockedUserId.mockResolvedValue('u-1');
    vi.mocked(createTrade).mockResolvedValue({ kind: 'ok', trade: { id: 't-1' } } as never);
    expect((await POST(post(PROPOSAL))).status).toBe(201);
    expect(pushTradeOffer).toHaveBeenCalledWith('t-1');
    vi.mocked(pushTradeOffer).mockClear();
    vi.mocked(botRespondToTrade).mockResolvedValueOnce('ACCEPTED');
    expect((await POST(post(PROPOSAL))).status).toBe(201);
    expect(pushTradeOffer).not.toHaveBeenCalled();
  });
});
