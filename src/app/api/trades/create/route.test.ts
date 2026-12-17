/**
 * app/api/trades/create/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for proposing a trade: auth.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { POST } from './route';

vi.mock('@/lib/server/bots', () => ({ botRespondToTrade: vi.fn(async () => null) }));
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
});
