/** Opt-in: point MODERATION_TEST_DATABASE_URL at an isolated disposable branch. */
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { closeFeedback, feedbackList, forgetOldFeedback, saveFeedback } from './feedback';

vi.mock('server-only', () => ({}));
const email = vi.hoisted(() => vi.fn());
vi.mock('./email', () => ({ sendEmail: email }));
vi.mock('./web-push', () => ({ sendWebPush: vi.fn() }));

it.skipIf(!process.env.MODERATION_TEST_DATABASE_URL)(
  'feedback waits once, is closed once and goes a year later',
  async () => {
    process.env.DATABASE_URL = process.env.MODERATION_TEST_DATABASE_URL;
    await prisma.rateLimitHit.deleteMany({ where: { bucket: { startsWith: 'feedback-alert' } } });
    const tag = randomUUID().slice(0, 8);
    const address = `${tag}-owner@example.invalid`;
    vi.stubEnv('MODERATOR_EMAILS', address);
    const { id } = await prisma.user.create({
      data: { username: `fb${tag}`, email: address, emailVerifiedAt: new Date() },
      select: { id: true },
    });
    try {
      const sent = { message: `Stuck ${tag}`, page: '/pack', device: 'Safari on iPhone' };
      await saveFeedback(id, sent);
      await saveFeedback(id, sent);
      await saveFeedback(id, { ...sent, message: `Also ${tag}` });
      const mine = async (list: 'waiting' | 'closed') =>
        (await feedbackList())[list].filter((row) => row.user.id === id);
      expect((await mine('waiting')).map((row) => row.message)).toEqual([
        `Also ${tag}`,
        `Stuck ${tag}`,
      ]);
      expect(email).toHaveBeenCalledOnce();
      expect(JSON.stringify(email.mock.calls)).not.toContain(`Stuck ${tag}`);

      const [, first] = await mine('waiting');
      expect(await closeFeedback(first!.id)).toBe(true);
      expect(await closeFeedback(first!.id)).toBe(false);
      expect(await mine('closed')).toHaveLength(1);

      const overAYear = new Date(Date.now() + 367 * 24 * 60 * 60 * 1000);
      await forgetOldFeedback(overAYear);
      expect(await mine('closed')).toHaveLength(0);
      expect(await mine('waiting')).toHaveLength(1);
    } finally {
      await prisma.user.delete({ where: { id } });
      await prisma.$disconnect();
    }
  },
);
