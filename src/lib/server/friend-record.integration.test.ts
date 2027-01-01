/** Opt-in: point FRIEND_RECORD_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { friendRecord } from './friend-record';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.FRIEND_RECORD_TEST_DATABASE_URL)('what two friends did', () => {
  const tag = randomUUID().slice(0, 8);
  const ids: string[] = [];
  const expiresAt = new Date(Date.now() + 86_400_000);
  const since = new Date('2027-01-02T12:00:00Z');

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.FRIEND_RECORD_TEST_DATABASE_URL;
    for (const name of ['ann', 'ben', 'cat']) {
      const user = await prisma.user.create({
        data: { username: `${name}${tag}`, email: `${name}${tag}@example.invalid` },
      });
      ids.push(user.id);
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  it('counts only what these two did with each other, seen from either side', async () => {
    const [ann, ben, cat] = ids as [string, string, string];
    const battle = (challengerId: string, opponentId: string, winnerId: string, more = {}) =>
      prisma.wikiBattle.create({
        data: {
          challengerId,
          opponentId,
          expiresAt,
          status: 'completed',
          state: { winnerId, reason: 'score', history: [{}], ...more },
        },
      });
    await battle(ann, ben, ann);
    await battle(ben, ann, ann);
    await battle(ben, ann, ben);
    await battle(ann, cat, ann);
    // Left before the first attack: nobody's win.
    await battle(ann, ben, ben, { reason: 'forfeit', history: [] });

    const group = (code: string, status: string, memberIds: string[]) =>
      prisma.wikiParty.create({
        data: {
          code: `${code}${tag}`,
          hostId: ann,
          creatorId: ann,
          status,
          memberIds,
          expiresAt,
          state: {},
        },
      });
    await group('A', 'finished', [ann, cat, ben]);
    await group('B', 'finished', [ann, cat]);
    await group('C', 'cancelled', [ann, ben]);

    const trade = (senderId: string, receiverId: string, status: string) =>
      prisma.trade.create({ data: { senderId, receiverId, status } });
    await trade(ann, ben, 'ACCEPTED');
    await trade(ben, ann, 'ACCEPTED');
    await trade(ben, ann, 'REJECTED');
    await trade(cat, ann, 'ACCEPTED');

    const shared = { since: since.toISOString(), groupBattles: 1, trades: 2 };
    expect(await friendRecord(ann, ben, since)).toEqual({ ...shared, wins: 2, losses: 1 });
    expect(await friendRecord(ben, ann, since)).toEqual({ ...shared, wins: 1, losses: 2 });
    expect(await friendRecord(ben, cat, since)).toMatchObject({
      wins: 0,
      losses: 0,
      groupBattles: 1,
      trades: 0,
    });
  });
});
