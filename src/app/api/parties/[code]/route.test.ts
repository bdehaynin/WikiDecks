import { beforeEach, expect, it, vi } from 'vitest';

import { PARTY_GUEST_COOKIE, PARTY_VISITOR_ID } from '@/lib/party-guest';

const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  jar: new Map<string, string>(),
  partyAction: vi.fn(),
  notePlayed: vi.fn(),
  allowed: true,
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => mocks.userId }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      mocks.jar.has(name) ? { name, value: mocks.jar.get(name)! } : undefined,
    set: (name: string, value: string) => void mocks.jar.set(name, value),
  }),
}));
vi.mock('@/lib/server/wiki-battles', () => ({
  BattleError: class BattleError extends Error {
    constructor(
      message: string,
      public status = 409,
    ) {
      super(message);
    }
  },
  partyAction: mocks.partyAction,
}));
vi.mock('@/lib/server/note-played', () => ({ notePlayed: mocks.notePlayed }));
vi.mock('@/lib/server/trivia-on-demand', () => ({ requestTriviaFor: vi.fn() }));
vi.mock('@/lib/server/shared-rate-limit', () => ({
  partyGuestLimiter: { attempt: async () => ({ allowed: mocks.allowed, retryAfterSeconds: 0 }) },
}));

import { BattleError } from '@/lib/server/wiki-battles';
import { GET, PATCH } from './route';

const context = { params: Promise.resolve({ code: 'ABC234' }) };
const send = (body: unknown) =>
  PATCH(
    new Request('http://localhost/api/parties/ABC234', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    context,
  );
const actor = () => mocks.partyAction.mock.lastCall![1] as string;

beforeEach(() => {
  mocks.userId = null;
  mocks.jar.clear();
  mocks.allowed = true;
  mocks.partyAction.mockReset().mockResolvedValue({ players: [] });
  mocks.notePlayed.mockClear();
});

it('shows the group to a visitor without giving them an identity', async () => {
  expect((await GET(new Request('http://localhost'), context)).status).toBe(200);
  expect(actor()).toBe(PARTY_VISITOR_ID);
  expect(mocks.jar.size).toBe(0);
});

it('gives a guest one identity of their own, kept from game to game', async () => {
  await send({ action: 'join', name: 'Anna' });
  const first = actor();
  const token = mocks.jar.get(PARTY_GUEST_COOKIE)!;
  expect(first).not.toBe(PARTY_VISITOR_ID);
  // The whole group reads the id: it must not give away the token that answers in their name.
  expect(token).toHaveLength(43);
  expect(first).not.toContain(token.slice(0, 8));
  await send({ action: 'answer', index: 0, answer: 1 });
  expect(actor()).toBe(first);
  await send({ action: 'join', name: 'Anna' });
  expect(actor()).toBe(first);
  // Nobody to count as having played today.
  expect(mocks.notePlayed).not.toHaveBeenCalled();

  mocks.jar.clear();
  await send({ action: 'join', name: 'Bob' });
  expect(actor()).not.toBe(first);
});

it('does not take a made-up cookie for an identity', async () => {
  mocks.jar.set(PARTY_GUEST_COOKIE, 'guest-visitor');
  await GET(new Request('http://localhost'), context);
  expect(actor()).toBe(PARTY_VISITOR_ID);
});

it('stops a flood of guests from one network', async () => {
  mocks.allowed = false;
  expect((await send({ action: 'join', name: 'Anna' })).status).toBe(429);
  expect(mocks.partyAction).not.toHaveBeenCalled();
});

it('plays as the account once signed in, and frees the seat taken as a guest', async () => {
  await send({ action: 'join', name: 'Anna' });
  const seat = actor();
  mocks.userId = 'anna';
  mocks.partyAction.mockClear();
  mocks.partyAction.mockRejectedValueOnce(new BattleError('Join this group first.', 403));
  expect((await send({ action: 'join' })).status).toBe(200);
  expect(mocks.partyAction.mock.calls).toEqual([
    ['ABC234', seat, { action: 'leave' }],
    ['ABC234', 'anna', { action: 'join' }],
  ]);
  expect(mocks.notePlayed).toHaveBeenCalledExactlyOnceWith('anna');
});
