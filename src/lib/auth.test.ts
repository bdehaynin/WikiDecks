/**
 * lib/auth.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for OAuth username derivation: profile names become valid,
 * register-compatible usernames, with deterministic fallbacks when the name
 * is missing or unusable.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SIGN_IN_THROTTLED } from './auth-entry';
import { BOOSTER_CAP } from './boosters';
import {
  authOptions,
  ensureOAuthUser,
  ipFromSignInRequest,
  loginAttemptAllowed,
  SESSION_RECHECK_MS,
} from './auth';
import { hashPassword } from './auth/password';
import { forgetAccount } from './server/account-check';
import { forgetSuspended } from './server/suspended-now';
import { isNeutralUsername, neutralUsernames } from './neutral-username';
import { parseUsername } from './username';

const suspended = vi.hoisted(() => ({ ids: [] as string[] }));

/** Stands in for the shared attempts table: one more hit per bucket and call. */
const attempts = vi.hoisted(() => new Map<unknown, number>());

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(async () => suspended.ids.map((id) => ({ id }))),
    },
    $queryRaw: vi.fn(async (_sql: unknown, bucket: unknown) => {
      const hits = attempts.get(bucket) ?? 0;
      attempts.set(bucket, hits + 1);
      return [{ hits, oldest: null }];
    }),
    $executeRaw: vi.fn(),
    $transaction: vi.fn((work: Promise<unknown>[]) => Promise.all(work)),
    webPushSubscription: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
  },
}));

import { prisma } from '@/lib/prisma';

const mockedFind = vi.mocked(prisma.user.findUnique);
const mockedCreate = vi.mocked(prisma.user.create);
const mockedFindFirst = vi.mocked(prisma.user.findFirst);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ensureOAuthUser signup grant', () => {
  it('starts fresh OAuth accounts at zero WikiCoins with a full 10-pack pile', async () => {
    mockedFind.mockResolvedValue(null);
    mockedCreate.mockResolvedValue({
      id: 'u-1',
      username: 'Ada',
      email: 'a@x',
      avatar: null,
    } as never);
    await ensureOAuthUser({ email: 'a@x' });
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ coins: 0, freeBoosters: BOOSTER_CAP }),
      }),
    );
    expect(BOOSTER_CAP).toBe(10);
  });

  it('never touches the stockpile when an existing user signs in', async () => {
    mockedFind.mockResolvedValue({
      id: 'u-9',
      username: 'Ada',
      email: 'a@x',
      avatar: null,
      emailVerifiedAt: new Date('2026-12-01T00:00:00Z'),
    } as never);
    const result = await ensureOAuthUser({ email: 'a@x' });
    expect(result.id).toBe('u-9');
    // No provision, no reset: the stored balance and refill clock survive login.
    // (`prisma.user` here exposes no `update` at all, so any write attempt
    // would throw - passing already proves the login path is read-only.)
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('drops the unproven password when the owner of the address arrives by Google', async () => {
    const update = vi.fn().mockResolvedValue({});
    (prisma.user as unknown as { update: typeof update }).update = update;
    mockedFind.mockResolvedValue({
      id: 'u-7',
      username: 'Ada',
      email: 'a@x',
      avatar: null,
      emailVerifiedAt: null,
    } as never);
    const result = await ensureOAuthUser({ email: 'a@x' });
    expect(result).toEqual({ id: 'u-7', username: 'Ada', email: 'a@x', avatar: null });
    expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u-7' },
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'u-7' },
      data: {
        emailVerifiedAt: expect.any(Date),
        passwordHash: null,
        sessionsValidFrom: expect.any(Date),
      },
    });
    delete (prisma.user as unknown as { update?: unknown }).update;
  });
});

describe('ensureOAuthUser when the neutral name is taken', () => {
  const uniqueError = () =>
    Object.assign(new Error('Unique constraint failed on the constraint: `users_username_key`'), {
      code: 'P2002',
    });

  it('skips a name owned by someone else, in any letter case, and takes the next one', async () => {
    mockedFind.mockResolvedValue(null);
    mockedFindFirst.mockResolvedValueOnce({ id: 'other' } as never).mockResolvedValueOnce(null);
    mockedCreate.mockImplementation((async (args: { data: { username: string } }) => ({
      id: 'u-2',
      username: args.data.username,
      email: 'a@x',
      avatar: null,
    })) as never);

    const result = await ensureOAuthUser({ email: 'a@x' });

    expect(isNeutralUsername(result.username)).toBe(true);
    expect(mockedFindFirst).toHaveBeenCalledTimes(2);
    expect(mockedFindFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { username: { equals: result.username, mode: 'insensitive' } },
      }),
    );
    expect(mockedCreate).toHaveBeenCalledTimes(1);
  });

  it('moves on when the name is grabbed between the check and the insert', async () => {
    mockedFind.mockResolvedValue(null);
    mockedFindFirst.mockResolvedValue(null);
    mockedCreate.mockRejectedValueOnce(uniqueError()).mockImplementationOnce((async (args: {
      data: { username: string };
    }) => ({
      id: 'u-3',
      username: args.data.username,
      email: 'a@x',
      avatar: null,
    })) as never);

    const result = await ensureOAuthUser({ email: 'a@x' });

    expect(result).toMatchObject({ id: 'u-3', email: 'a@x' });
    expect(isNeutralUsername(result.username)).toBe(true);
    expect(mockedCreate).toHaveBeenCalledTimes(2);
  });

  it('signs into the row that won when the same email was created concurrently', async () => {
    const winner = { id: 'u-4', username: 'Ada', email: 'a@x', avatar: null };
    mockedFind.mockResolvedValueOnce(null).mockResolvedValueOnce(winner as never);
    mockedFindFirst.mockResolvedValue(null);
    mockedCreate.mockRejectedValueOnce(uniqueError());

    await expect(ensureOAuthUser({ email: 'a@x' })).resolves.toEqual(winner);
    expect(mockedCreate).toHaveBeenCalledTimes(1);
  });

  it('still throws errors that are not about a taken name', async () => {
    mockedFind.mockResolvedValue(null);
    mockedFindFirst.mockResolvedValue(null);
    mockedCreate.mockRejectedValueOnce(new Error('connection lost'));

    await expect(ensureOAuthUser({ email: 'a@x' })).rejects.toThrow('connection lost');
  });
});

describe('neutralUsernames', () => {
  it('gives numbered names that players could have chosen and the welcome bubble knows', () => {
    for (const random of [() => 0, () => 0.9999999, Math.random]) {
      for (const name of neutralUsernames(random)) {
        expect(isNeutralUsername(name)).toBe(true);
        expect(parseUsername(name).ok).toBe(true);
      }
    }
    expect(isNeutralUsername('PlayerOne')).toBe(false);
  });
});

describe('ipFromSignInRequest', () => {
  it('reads forwarded chains, real-ip fallbacks and unknowns', () => {
    expect(ipFromSignInRequest({ headers: { 'x-forwarded-for': '9.9.9.9, 1.1.1.1' } })).toBe(
      '9.9.9.9',
    );
    expect(ipFromSignInRequest({ headers: { 'x-real-ip': '8.8.8.8' } })).toBe('8.8.8.8');
    expect(ipFromSignInRequest({ headers: {} })).toBe('unknown');
    expect(ipFromSignInRequest(undefined)).toBe('unknown');
    expect(ipFromSignInRequest(null)).toBe('unknown');
    expect(ipFromSignInRequest({ headers: new Headers({ 'x-forwarded-for': '7.7.7.7' }) })).toBe(
      '7.7.7.7',
    );
  });
});

describe('loginAttemptAllowed', () => {
  it('caps one email after ten attempts', async () => {
    const email = `throttle-target-${Date.now()}@example.com`;
    for (let i = 0; i < 10; i += 1) {
      expect(await loginAttemptAllowed(`10.0.0.${i}`, email)).toBe(true);
    }
    expect(await loginAttemptAllowed('10.9.9.9', email)).toBe(false);
  });

  it('caps one IP after two hundred attempts across emails', async () => {
    const ip = `192.0.2.${(Number(Date.now() % 200) + 1).toString()}`;
    for (let i = 0; i < 200; i += 1) {
      expect(await loginAttemptAllowed(ip, `spray-${Date.now()}-${i}@example.com`)).toBe(true);
    }
    expect(await loginAttemptAllowed(ip, `spray-${Date.now()}-last@example.com`)).toBe(false);
  });
});

describe('credentials authorize', () => {
  it('denies unknown accounts through the throttle without leaking them', async () => {
    mockedFind.mockResolvedValue(null);
    // NextAuth v4 stashes the config (including `authorize`) under
    // `provider.options`; the top-level `authorize` is a null stub.
    const provider = authOptions.providers.find(
      (entry) => entry.id === 'credentials',
    ) as unknown as {
      options: {
        authorize: (credentials: Record<string, string>, req: unknown) => Promise<unknown>;
      };
    };
    await expect(
      provider.options.authorize(
        { email: 'ghost@example.com', password: 'long-enough-password' },
        undefined,
      ),
    ).resolves.toBeNull();
    expect(mockedFind).toHaveBeenCalled();

    for (let i = 0; i < 10; i += 1) await loginAttemptAllowed(`10.1.0.${i}`, 'ghost@example.com');
    await expect(
      provider.options.authorize({ email: 'ghost@example.com', password: 'x' }, undefined),
    ).rejects.toThrow(SIGN_IN_THROTTLED);
  });
});

describe('session check', () => {
  const jwt = authOptions.callbacks!.jwt! as unknown as (args: {
    token: Record<string, unknown>;
    user?: Record<string, unknown>;
    trigger?: string;
  }) => Promise<Record<string, unknown>>;
  const signedInAt = Date.now() - SESSION_RECHECK_MS * 3;
  const stale = () => ({
    id: 'u-1',
    username: 'old',
    signedInAt,
    checkedAt: Date.now() - SESSION_RECHECK_MS - 1,
  });
  beforeEach(() => forgetAccount('u-1'));
  const account = (sessionsValidFrom: Date | null) =>
    mockedFind.mockResolvedValue({ username: 'new', avatar: null, sessionsValidFrom } as never);

  it('costs no database read right after a check', async () => {
    const token = { ...stale(), checkedAt: Date.now() - 1000 };
    await expect(jwt({ token })).resolves.toMatchObject({ username: 'old' });
    expect(mockedFind).not.toHaveBeenCalled();
  });

  it('keeps a valid session and refreshes the name', async () => {
    account(null);
    await expect(jwt({ token: stale() })).resolves.toMatchObject({ id: 'u-1', username: 'new' });
    forgetAccount('u-1');
    account(new Date(signedInAt - 1));
    await expect(jwt({ token: stale() })).resolves.toMatchObject({ id: 'u-1' });
  });

  it('looks once for all the requests of a player who stays on a page', async () => {
    account(null);
    const tokens = await Promise.all([1, 2, 3].map(() => jwt({ token: stale() })));
    await jwt({ token: stale() });
    expect(mockedFind).toHaveBeenCalledTimes(1);
    expect(tokens[0]).toMatchObject({ username: 'new' });
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    try {
      await jwt({ token: stale() });
      expect(mockedFind).toHaveBeenCalledTimes(2);
      // A player who just changed their name is read again at once.
      await jwt({ token: stale(), trigger: 'update' });
      expect(mockedFind).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends sessions from before a password reset, and those that carry no date', async () => {
    account(new Date(signedInAt + 1));
    await expect(jwt({ token: stale() })).rejects.toThrow('Session ended');
    await expect(jwt({ token: { id: 'u-1' } })).rejects.toThrow('Session ended');
  });

  it('ends the session of a deleted account', async () => {
    mockedFind.mockResolvedValue(null);
    await expect(jwt({ token: stale() })).rejects.toThrow('Session ended');
  });

  it('keeps players signed in while the database is unreachable', async () => {
    mockedFind.mockRejectedValue(new Error('down'));
    await expect(jwt({ token: stale() })).resolves.toMatchObject({ id: 'u-1', username: 'old' });
  });
});

describe('a suspended account', () => {
  const account = {
    id: 'u-1',
    username: 'Ada',
    email: 'ada@example.com',
    avatar: null,
    emailVerifiedAt: new Date(),
    suspendedAt: new Date(),
    suspendedUntil: null,
    suspensionReason: 'insults',
  };
  const authorize = (password: string) =>
    (
      authOptions.providers.find((entry) => entry.id === 'credentials') as unknown as {
        options: { authorize: (input: Record<string, string>, req: unknown) => Promise<unknown> };
      }
    ).options.authorize({ email: account.email, password }, undefined);

  it('is told so only after the right password, and gets in again after the end date', async () => {
    const passwordHash = await hashPassword('the-right-password');
    mockedFind.mockResolvedValue({ ...account, passwordHash } as never);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(authorize('a-wrong-password')).resolves.toBeNull();
    await expect(authorize('the-right-password')).rejects.toThrow('SUSPENDED.insults.0');
    mockedFind.mockResolvedValue({
      ...account,
      passwordHash,
      suspendedUntil: new Date(Date.now() - 1),
    } as never);
    await expect(authorize('the-right-password')).resolves.toMatchObject({ id: 'u-1' });
  });

  it('is sent back from Google with the reason', async () => {
    mockedFind.mockResolvedValue(account as never);
    const answer = await authOptions.callbacks!.signIn!({
      user: { id: 'google-id', email: account.email, name: 'Ada' },
      account: { provider: 'google', type: 'oauth', providerAccountId: 'google-id' },
      profile: { email_verified: true },
    } as never);
    expect(answer).toBe('/login?error=SUSPENDED.insults.0');
  });

  it('loses its open sessions, even one checked a moment ago', async () => {
    const jwt = authOptions.callbacks!.jwt! as unknown as (args: {
      token: Record<string, unknown>;
    }) => Promise<unknown>;
    const token = { id: 'u-1', signedInAt: Date.now(), checkedAt: Date.now() };
    await expect(jwt({ token })).resolves.toBe(token);
    suspended.ids = ['u-1'];
    forgetSuspended();
    await expect(jwt({ token })).rejects.toThrow('suspended');
    await expect(jwt({ token: { ...token, id: 'u-2' } })).resolves.toMatchObject({ id: 'u-2' });
    suspended.ids = [];
    forgetSuspended();
    await expect(jwt({ token })).resolves.toBe(token);
  });
});

describe('Google sign-in', () => {
  const signIn = (profile: Record<string, unknown>) =>
    authOptions.callbacks!.signIn!({
      user: { id: 'google-id', email: 'ada@example.com', name: 'Ada' },
      account: { provider: 'google', type: 'oauth', providerAccountId: 'google-id' },
      profile,
    } as never);

  it('opens the account of an address Google has verified', async () => {
    mockedFind.mockResolvedValue({
      id: 'u1',
      username: 'Ada',
      email: 'ada@example.com',
      avatar: null,
      emailVerifiedAt: new Date(),
    } as never);
    expect(await signIn({ email_verified: true })).toBe(true);
  });

  it('refuses an address Google has not verified, without reading any account', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await signIn({ email_verified: false })).toBe(false);
    expect(await signIn({})).toBe(false);
    expect(mockedFind).not.toHaveBeenCalled();
  });
});
