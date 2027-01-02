/** The lost password path from the form to the new password, with a small database in memory. */
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

interface Row {
  id: string;
  userId: string;
  email: string;
  purpose: string;
  tokenHash: string;
  usedAt: Date | null;
  expiresAt: Date;
}
const db = vi.hoisted(() => ({
  tokens: [] as Row[],
  user: { id: 'u1', email: 'ada@example.com', username: 'ada', emailVerifiedAt: null } as Record<
    string,
    unknown
  >,
  pushDeleted: vi.fn(),
  mailed: vi.fn(),
  allowed: true,
}));

vi.mock('@/lib/server/email', () => ({ sendEmail: db.mailed }));
vi.mock('@/lib/server/account-check', () => ({ forgetAccount: vi.fn() }));
vi.mock('@/lib/server/shared-rate-limit', () => {
  const limiter = {
    attempt: async () => ({ allowed: db.allowed, retryAfterSeconds: 9 }),
    clear: vi.fn(),
  };
  return {
    authTokenIpLimiter: limiter,
    loginEmailLimiter: limiter,
    passwordResetIpLimiter: limiter,
    passwordResetEmailLimiter: limiter,
  };
});
vi.mock('@/lib/prisma', () => {
  type Where = { id?: string; userId?: string; purpose?: string; expiresAt?: { gt: Date } };
  return {
    prisma: {
      $transaction: (writes: Promise<unknown>[]) => Promise.all(writes),
      authToken: {
        create: async ({ data }: { data: Omit<Row, 'id' | 'usedAt'> }) =>
          db.tokens.push({ ...data, id: `t${db.tokens.length}`, usedAt: null }),
        findUnique: async ({ where }: { where: { tokenHash: string } }) => {
          const row = db.tokens.find((token) => token.tokenHash === where.tokenHash);
          return row ? { ...row, user: { email: db.user.email } } : null;
        },
        // Every caller only touches unused rows.
        updateMany: async ({ where, data }: { where: Where; data: { usedAt: Date } }) => {
          const rows = db.tokens.filter(
            (token) =>
              !token.usedAt &&
              (!where.id || token.id === where.id) &&
              (!where.userId || token.userId === where.userId) &&
              (!where.purpose || token.purpose === where.purpose) &&
              (!where.expiresAt || token.expiresAt > where.expiresAt.gt),
          );
          for (const row of rows) row.usedAt = data.usedAt;
          return { count: rows.length };
        },
        deleteMany: async () => ({ count: 0 }),
      },
      user: {
        findUnique: async ({ where }: { where: { email?: string } }) =>
          !where.email || where.email === db.user.email ? { ...db.user } : null,
        update: async ({ data }: { data: object }) => Object.assign(db.user, data),
      },
      webPushSubscription: { deleteMany: db.pushDeleted },
    },
  };
});

import { POST as forgot } from '../forgot-password/route';
import { verifyPassword } from '@/lib/auth/password';
import { POST as reset } from './route';

const post = (body: unknown) =>
  new Request('https://wiki-decks.com/api/auth', { method: 'POST', body: JSON.stringify(body) });

/** Asks for a link and reads the token out of the email. */
async function askForLink(email = 'ada@example.com'): Promise<string> {
  db.mailed.mockClear();
  expect((await forgot(post({ email }))).status).toBe(200);
  const text: string = db.mailed.mock.calls[0]?.[0].text ?? '';
  return /token=([\w-]+)/.exec(text)?.[1] ?? '';
}
const use = async (token: string, password = 'a-new-password') =>
  (await reset(post({ token, password }))).status;

beforeEach(() => {
  db.tokens.length = 0;
  db.pushDeleted.mockReset().mockResolvedValue({ count: 0 });
  db.mailed.mockReset().mockResolvedValue({ sent: true });
  db.allowed = true;
  Object.assign(db.user, {
    email: 'ada@example.com',
    emailVerifiedAt: null,
    sessionsValidFrom: null,
    passwordHash: 'old',
  });
});

it('changes the password once, signs out every device and confirms the address', async () => {
  const token = await askForLink('  Ada@Example.com ');
  expect(JSON.stringify(db.tokens)).not.toContain(token);
  expect(await use(token)).toBe(200);
  expect(await verifyPassword('a-new-password', db.user.passwordHash as string)).toBe(true);
  expect(db.user.sessionsValidFrom).toBeInstanceOf(Date);
  expect(db.user.emailVerifiedAt).toBeInstanceOf(Date);
  expect(db.pushDeleted).toHaveBeenCalledOnce();
  expect(await use(token, 'another-password')).toBe(400);
  expect(await verifyPassword('a-new-password', db.user.passwordHash as string)).toBe(true);
});

it('only takes the newest link, before it expires, for the address it was sent to', async () => {
  const older = await askForLink();
  const newer = await askForLink();
  expect(await use(older)).toBe(400);

  db.tokens.at(-1)!.expiresAt = new Date(Date.now() - 1);
  expect(await use(newer)).toBe(400);

  const moved = await askForLink();
  db.user.email = 'someone-else@example.com';
  expect(await use(moved)).toBe(400);
  expect(db.user.passwordHash).toBe('old');
});

it('refuses a link made to confirm an address, and keeps the link after a weak password', async () => {
  const token = await askForLink();
  expect(await use(token, 'short')).toBe(400);
  db.tokens[0]!.purpose = 'VERIFY_EMAIL';
  expect(await use(token)).toBe(400);
  db.tokens[0]!.purpose = 'RESET_PASSWORD';
  expect(await use(token)).toBe(200);
});

it('answers the same for an address without an account, and sends nothing', async () => {
  const known = await forgot(post({ email: 'ada@example.com' }));
  db.mailed.mockClear();
  const unknown = await forgot(post({ email: 'nobody@example.com' }));
  expect([unknown.status, await unknown.text()]).toEqual([known.status, await known.text()]);
  expect(db.mailed).not.toHaveBeenCalled();
});

it('stops too many tries', async () => {
  db.allowed = false;
  expect(await use('x'.repeat(43))).toBe(429);
  expect((await forgot(post({ email: 'ada@example.com' }))).status).toBe(429);
});
