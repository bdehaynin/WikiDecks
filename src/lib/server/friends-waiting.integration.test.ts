/** Opt-in: point NOTIFICATIONS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const emails = vi.hoisted(() => [] as { to: string; subject: string; text: string }[]);
vi.mock('@/lib/server/email', () => ({
  sendEmail: async (message: { to: string; subject: string; text: string }) => {
    emails.push(message);
    return { sent: true };
  },
}));

import { prisma } from '@/lib/prisma';
import { sendFriendReminders, sendFreePackReminders } from './reminders';

const HOUR = 3_600_000;

describe.skipIf(!process.env.NOTIFICATIONS_TEST_DATABASE_URL)(
  'the evening email about friends waiting, with real PostgreSQL',
  () => {
    const prefix = `waiting-${randomUUID().slice(0, 8)}`;
    /** 7 PM in Tokyo, a real evening run. */
    const now = new Date();
    now.setUTCHours(10, 0, 0, 0);
    const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
    const people: Record<string, string> = {};

    async function player(name: string, data: Record<string, unknown> = {}) {
      const user = await prisma.user.create({
        data: {
          username: `${prefix}-${name}`,
          email: `${prefix}-${name}@wiki.org`,
          timeZone: 'Asia/Tokyo',
          lastSeenAt: ago(30),
          ...data,
        },
        select: { id: true },
      });
      people[name] = user.id;
    }
    const mine = (name: string) =>
      emails.filter((mail) => mail.to === `${prefix}-${name}@wiki.org`);

    function battle(challenger: string, opponent: string, turn: string, updatedAt: Date) {
      const side = (name: string) => ({ id: people[name], deck: [1, 2, 3] });
      return prisma.wikiBattle.create({
        data: {
          challengerId: people[challenger]!,
          opponentId: people[opponent]!,
          status: 'active',
          state: {
            players: [side(challenger), side(opponent)],
            turnUserId: people[turn],
            pending: null,
            winnerId: null,
            history: [],
          },
          expiresAt: new Date(now.getTime() + 6 * HOUR),
          updatedAt,
        },
      });
    }

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.NOTIFICATIONS_TEST_DATABASE_URL;
      process.env.NEXTAUTH_SECRET = 'integration-secret';
      for (const name of ['theo', 'june', 'quiet', 'here']) await player(name);
      await player('ada', { emailFreePack: true, freeBoosters: 5 });
      await player('off', { emailFriends: false });
      await player('phone');
      await player('visitor', { lastSeenAt: ago(0.5) });
      await player('robot', { isBot: true });
      await prisma.webPushSubscription.create({
        data: {
          userId: people.phone!,
          endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}`,
          p256dh: 'p',
          auth: 'a',
        },
      });
      await battle('theo', 'ada', 'ada', ago(5));
      // Seen before they left, not their turn, and against a player run by the game.
      await battle('ada', 'june', 'ada', ago(40));
      await battle('quiet', 'theo', 'theo', ago(5));
      await battle('robot', 'quiet', 'quiet', ago(5));
      for (const name of ['ada', 'off', 'phone', 'visitor']) {
        await prisma.trade.create({
          data: { senderId: people.june!, receiverId: people[name]!, createdAt: ago(3) },
        });
      }
    });

    beforeEach(() => {
      emails.length = 0;
    });

    afterAll(async () => {
      await prisma.user.deleteMany({ where: { username: { startsWith: prefix } } });
      await prisma.$disconnect();
    });

    it('sums up what came in while the player was away', async () => {
      await sendFriendReminders(now);
      expect(mine('ada').map((mail) => mail.subject)).toEqual([
        `${prefix}-theo and ${prefix}-june are waiting for you on WikiDecks`,
      ]);
      expect(mine('ada')[0]!.text).toContain('Play before 1 AM on');
      expect(mine('ada')[0]!.text).not.toContain('2 battles');
      // It was Theo's turn in the other one.
      expect(mine('theo')).toHaveLength(1);
      for (const name of ['quiet', 'off', 'phone', 'visitor', 'here', 'june']) {
        expect(mine(name)).toHaveLength(0);
      }
    });

    it('is the one reminder of that evening, and never repeats what it said', async () => {
      await prisma.emailNotice.updateMany({
        where: { userId: people.ada!, kind: 'FRIENDS' },
        data: { createdAt: now },
      });
      await sendFriendReminders(new Date(now.getTime() + HOUR));
      await sendFreePackReminders(new Date(now.getTime() + HOUR));
      expect(mine('ada')).toHaveLength(0);

      const nextDay = new Date(now.getTime() + 24 * HOUR);
      await sendFriendReminders(nextDay);
      expect(mine('ada')).toHaveLength(0);

      await prisma.friendship.create({
        data: {
          requesterId: people.quiet!,
          addresseeId: people.ada!,
          createdAt: new Date(now.getTime() + 20 * HOUR),
        },
      });
      await sendFriendReminders(nextDay);
      expect(mine('ada').map((mail) => mail.subject)).toEqual([
        `${prefix}-quiet wants to be your friend on WikiDecks`,
      ]);
    });
  },
);
