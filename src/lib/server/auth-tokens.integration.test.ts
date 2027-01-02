/** Opt-in: point ACCOUNTS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { prisma } from '@/lib/prisma';
import {
  consumeAuthToken,
  findSpentVerification,
  isLiveAuthToken,
  issueAuthToken,
  TOKEN_TTL_MS,
} from './auth-tokens';

/** The links that confirm an address or set a new password: whoever holds one owns the account. */
describe.skipIf(!process.env.ACCOUNTS_TEST_DATABASE_URL)(
  'account links with real PostgreSQL',
  () => {
    const tag = randomUUID().slice(0, 8);
    const email = `${tag}@example.com`;
    let userId = '';

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.ACCOUNTS_TEST_DATABASE_URL;
      ({ id: userId } = await prisma.user.create({
        data: { username: `links-${tag}`, email },
        select: { id: true },
      }));
    });
    beforeEach(async () => {
      await prisma.user.update({ where: { id: userId }, data: { email, emailVerifiedAt: null } });
    });
    afterAll(async () => {
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.$disconnect();
    });

    it('works once, even when opened twice at the same time', async () => {
      const token = await issueAuthToken(userId, email, 'RESET_PASSWORD');
      await expect(isLiveAuthToken(token, 'RESET_PASSWORD')).resolves.toBe(true);
      const uses = await Promise.all(
        Array.from({ length: 5 }, () => consumeAuthToken(token, 'RESET_PASSWORD')),
      );
      expect(uses.filter(Boolean)).toEqual([{ userId, email }]);
      await expect(isLiveAuthToken(token, 'RESET_PASSWORD')).resolves.toBe(false);
    });

    it('keeps no usable link in the database', async () => {
      const token = await issueAuthToken(userId, email, 'RESET_PASSWORD');
      const rows = await prisma.authToken.findMany({ where: { userId } });
      expect(JSON.stringify(rows)).not.toContain(token);
    });

    it('never sets a password with a confirmation link', async () => {
      const token = await issueAuthToken(userId, email, 'VERIFY_EMAIL');
      await expect(consumeAuthToken(token, 'RESET_PASSWORD')).resolves.toBeNull();
      await expect(consumeAuthToken(token, 'VERIFY_EMAIL')).resolves.toEqual({ userId, email });
    });

    it('dies with time, with a newer link, and with the address it was sent to', async () => {
      const late = new Date(Date.now() + TOKEN_TTL_MS.RESET_PASSWORD);
      const first = await issueAuthToken(userId, email, 'RESET_PASSWORD');
      await expect(consumeAuthToken(first, 'RESET_PASSWORD', late)).resolves.toBeNull();
      const second = await issueAuthToken(userId, email, 'RESET_PASSWORD');
      await expect(consumeAuthToken(first, 'RESET_PASSWORD')).resolves.toBeNull();
      await prisma.user.update({ where: { id: userId }, data: { email: `new-${email}` } });
      await expect(consumeAuthToken(second, 'RESET_PASSWORD')).resolves.toBeNull();
    });

    it('still reads as confirmed when a mail scanner opened the link first', async () => {
      const token = await issueAuthToken(userId, email, 'VERIFY_EMAIL');
      await expect(findSpentVerification(token)).resolves.toBeNull();
      await consumeAuthToken(token, 'VERIFY_EMAIL');
      await expect(findSpentVerification(token)).resolves.toBeNull();
      await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
      await expect(findSpentVerification(token)).resolves.toEqual({ email });
    });
  },
);
