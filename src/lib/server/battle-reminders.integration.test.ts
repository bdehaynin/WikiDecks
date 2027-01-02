/** Opt-in: point BATTLE_REMINDERS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const push = vi.hoisted(() => ({
  reached: 1,
  sent: [] as Array<{ userId: string; title: string; seconds: number }>,
}));
vi.mock('@/lib/server/web-push', () => ({
  sendWebPush: async (userId: string, message: { title: string }, seconds: number) => {
    push.sent.push({ userId, title: message.title, seconds });
    return push.reached;
  },
}));

import { prisma } from '@/lib/prisma';
import { sendBattleReminders } from './battle-reminders';

describe.skipIf(!process.env.BATTLE_REMINDERS_TEST_DATABASE_URL)(
  'battle reminders with real PostgreSQL',
  () => {
    const prefix = `turn-${randomUUID().slice(0, 8)}`;
    const now = new Date('2027-03-05T20:20:00Z');
    const stopAt = () => Date.now() + 60_000;
    const ids: string[] = [];

    async function battle(turn: 0 | 1, minutesLeft: number) {
      const row = await prisma.wikiBattle.create({
        data: {
          challengerId: ids[0]!,
          opponentId: ids[1]!,
          status: 'active',
          state: {
            players: ids.slice(0, 2).map((id) => ({ id, deck: [{}, {}, {}] })),
            turnUserId: ids[turn]!,
            pending: null,
            winnerId: null,
            history: [],
          },
          expiresAt: new Date(now.getTime() + minutesLeft * 60_000),
        },
        select: { id: true },
      });
      return row.id;
    }

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.BATTLE_REMINDERS_TEST_DATABASE_URL;
      for (const name of ['a', 'b']) {
        const user = await prisma.user.create({
          data: {
            username: `${prefix}-${name}`,
            email: `${prefix}-${name}@example.com`,
            timeZone: 'Europe/London',
            webPushSubscriptions: {
              create: {
                endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}-${name}`,
                p256dh: 'p',
                auth: 'a',
              },
            },
          },
          select: { id: true },
        });
        ids.push(user.id);
      }
    });

    afterAll(async () => {
      await prisma.user.deleteMany({ where: { username: { startsWith: prefix } } });
      await prisma.$disconnect();
    });

    const mine = () => push.sent.splice(0).filter((one) => ids.includes(one.userId));

    it('reminds the player who owes the move, once, and tries again when no phone took it', async () => {
      await battle(0, 60);
      push.reached = 0;
      await sendBattleReminders(now, stopAt());
      expect(mine()).toHaveLength(1);
      push.reached = 1;
      await sendBattleReminders(now, stopAt());
      expect(mine()).toEqual([
        { userId: ids[0], title: `Your move against ${prefix}-b`, seconds: 3600 },
      ]);
      await sendBattleReminders(now, stopAt());
      expect(mine()).toEqual([]);
    });

    it('sends one push for several battles, and none for a move still far from its end', async () => {
      await battle(1, 90);
      await battle(1, 120);
      await battle(1, 23 * 60);
      await sendBattleReminders(now, stopAt());
      expect(mine()).toEqual([
        { userId: ids[1], title: '2 battles are waiting for you', seconds: 5400 },
      ]);
    });

    it('leaves alone a quick match that never began', async () => {
      const id = await battle(0, 50);
      const noDecks = { players: ids.slice(0, 2).map((player) => ({ id: player, deck: [] })) };
      await prisma.wikiBattle.update({
        where: { id },
        data: { status: 'deck_selection', state: { ...noDecks, turnUserId: null, pending: null } },
      });
      await prisma.user.update({ where: { id: ids[1]! }, data: { isBot: true } });
      await sendBattleReminders(now, stopAt());
      expect(mine()).toEqual([]);
      await prisma.user.update({ where: { id: ids[1]! }, data: { isBot: false } });
      await sendBattleReminders(now, stopAt());
      expect(mine().map((one) => one.title)).toContain(`Your move against ${prefix}-b`);
    });
  },
);
