/** Opt-in: point NOTIFICATIONS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const sent = vi.hoisted(() => ({
  emails: [] as { to: string; subject: string; headers?: Record<string, string> }[],
  pushes: [] as { userId: string; tag: string }[],
}));
vi.mock('@/lib/server/email', () => ({
  sendEmail: async (message: { to: string; subject: string; headers?: Record<string, string> }) => {
    sent.emails.push(message);
    return { sent: true };
  },
}));
vi.mock('@/lib/server/web-push', () => ({
  PUSH_KEEP_SECONDS: 86_400,
  pushPublicKey: () => 'test-key',
  sendWebPush: async (userId: string, message: { tag: string }) => {
    sent.pushes.push({ userId, tag: message.tag });
    return 1;
  },
}));

import { prisma } from '@/lib/prisma';
import { POST as unsubscribe } from '@/app/api/email/unsubscribe/route';
import { emailAuctionNotice, outbidEmail, unsubscribeToken } from './email-notices';
import { runReminders } from './reminders';

const HOUR = 60 * 60 * 1000;
const OUTBID_EMAIL = outbidEmail({ auctionId: 'lot1', cardTitle: 'Mount Fuji', amount: 120 });

describe.skipIf(!process.env.NOTIFICATIONS_TEST_DATABASE_URL)(
  'notification emails with real PostgreSQL',
  () => {
    const prefix = `notify-${randomUUID().slice(0, 8)}`;
    const now = new Date('2026-12-17T20:00:00Z');
    type Name = 'streaker' | 'graceful' | 'both' | 'away' | 'awayNoOptIn' | 'online' | 'bot';
    const ids = {} as Record<Name, string>;

    async function player(name: Name, data: Record<string, unknown> = {}) {
      const user = await prisma.user.create({
        data: { username: `${prefix}-${name}`, email: `${prefix}-${name}@example.com`, ...data },
        select: { id: true },
      });
      ids[name] = user.id;
    }

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.NOTIFICATIONS_TEST_DATABASE_URL;
      process.env.NEXTAUTH_SECRET = 'integration-secret';
      const yesterday = new Date('2026-12-16T00:00:00Z');
      await player('streaker', {
        dailyStreak: 5,
        dailyStreakBest: 5,
        lastDailyClaimDate: yesterday,
        dailyStreakGraceUsed: true,
        emailStreak: true,
        lastSeenAt: new Date(now.getTime() - 2 * HOUR),
      });
      await player('graceful', {
        dailyStreak: 5,
        dailyStreakBest: 5,
        lastDailyClaimDate: yesterday,
        dailyStreakGraceUsed: false,
        emailStreak: true,
      });
      await player('both', {
        dailyStreak: 5,
        dailyStreakBest: 5,
        lastDailyClaimDate: yesterday,
        dailyStreakGraceUsed: true,
        emailStreak: true,
        emailFreePack: true,
        lastSeenAt: new Date(now.getTime() - 30 * HOUR),
      });
      await player('away', {
        emailFreePack: true,
        lastSeenAt: new Date(now.getTime() - 30 * HOUR),
      });
      await player('awayNoOptIn', { lastSeenAt: new Date(now.getTime() - 30 * HOUR) });
      await player('online', { lastSeenAt: new Date(now.getTime() - 2 * 60 * 1000) });
      await player('bot', {
        isBot: true,
        emailFreePack: true,
        email: `${prefix}-bot@players.wiki-decks.invalid`,
        lastSeenAt: new Date(now.getTime() - 30 * HOUR),
      });
      await prisma.webPushSubscription.create({
        data: {
          userId: ids.awayNoOptIn,
          endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}`,
          p256dh: 'p',
          auth: 'a',
        },
      });
    });

    beforeEach(() => {
      sent.emails.length = 0;
      sent.pushes.length = 0;
    });

    afterAll(async () => {
      await prisma.user.deleteMany({ where: { username: { startsWith: prefix } } });
      await prisma.$disconnect();
    });

    it('sends each due reminder once, by the channels the player has', async () => {
      const first = await runReminders(now);
      const to = sent.emails.map((email) => email.to);
      expect(to).toContain(`${prefix}-streaker@example.com`);
      expect(to).toContain(`${prefix}-away@example.com`);
      expect(to).not.toContain(`${prefix}-graceful@example.com`);
      expect(to).not.toContain(`${prefix}-awayNoOptIn@example.com`);
      expect(to.some((address) => address.includes('-bot@'))).toBe(false);
      expect(sent.pushes.map((push) => push.userId)).toContain(ids.awayNoOptIn);
      expect(first.streak).toBeGreaterThanOrEqual(1);

      sent.emails.length = 0;
      sent.pushes.length = 0;
      await runReminders(new Date(now.getTime() + HOUR));
      expect(
        sent.emails.filter((email) => email.to.startsWith(prefix)).length +
          sent.pushes.filter((push) => Object.values(ids).includes(push.userId)).length,
      ).toBe(0);
    });

    it('sends one reminder an evening: the streak first, the free packs the next day', async () => {
      const mine = () => sent.emails.filter((email) => email.to === `${prefix}-both@example.com`);
      const kinds = () =>
        prisma.emailNotice
          .findMany({ where: { userId: ids.both }, orderBy: { createdAt: 'asc' } })
          .then((rows) => rows.map((row) => row.kind));
      expect(await kinds()).toEqual(['STREAK']);
      // The database dated it by the real clock, not by this test's evening.
      await prisma.emailNotice.updateMany({
        where: { userId: ids.both },
        data: { createdAt: now },
      });
      await runReminders(new Date(now.getTime() + 24 * HOUR));
      expect(mine()).toHaveLength(1);
      expect(await kinds()).toEqual(['STREAK', 'FREE_PACK']);
    });

    it('emails an outbid player once per auction, and only while away', async () => {
      await emailAuctionNotice(ids.online, 'OUTBID', `${prefix}-a1`, OUTBID_EMAIL, now);
      expect(sent.emails).toHaveLength(0);
      await emailAuctionNotice(ids.away, 'OUTBID', `${prefix}-a1`, OUTBID_EMAIL, now);
      await emailAuctionNotice(ids.away, 'OUTBID', `${prefix}-a1`, OUTBID_EMAIL, now);
      expect(sent.emails).toHaveLength(1);
      expect(sent.emails[0]?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      await emailAuctionNotice(ids.bot, 'OUTBID', `${prefix}-a2`, OUTBID_EMAIL, now);
      expect(sent.emails).toHaveLength(1);
    });

    it('unsubscribes with the emailed token, one kind or all', async () => {
      const token = unsubscribeToken(ids.away)!;
      const one = await unsubscribe(
        new Request(
          `https://example.com/api/email/unsubscribe?t=${encodeURIComponent(token)}&k=OUTBID`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'List-Unsubscribe=One-Click',
          },
        ),
      );
      expect(one.status).toBe(200);
      let row = await prisma.user.findUniqueOrThrow({ where: { id: ids.away } });
      expect(row.emailOutbid).toBe(false);
      expect(row.emailFreePack).toBe(true);

      const all = await unsubscribe(
        new Request('https://example.com/api/email/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ t: token, k: 'ALL' }),
        }),
      );
      expect(all.status).toBe(200);
      row = await prisma.user.findUniqueOrThrow({ where: { id: ids.away } });
      expect([row.emailOutbid, row.emailSold, row.emailStreak, row.emailFreePack]).toEqual([
        false,
        false,
        false,
        false,
      ]);

      const forged = await unsubscribe(
        new Request(`https://example.com/api/email/unsubscribe?t=${ids.online}.bad&k=ALL`, {
          method: 'POST',
        }),
      );
      expect(forged.status).toBe(400);
    });
  },
);
