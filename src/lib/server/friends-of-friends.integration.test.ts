/** Opt-in: point FRIENDS_OF_FRIENDS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { friendsOfFriends } from './friends-of-friends';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.FRIENDS_OF_FRIENDS_TEST_DATABASE_URL)('friends of friends', () => {
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `${name}-${tag}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.FRIENDS_OF_FRIENDS_TEST_DATABASE_URL;
    const people: Record<string, object> = {
      me: {},
      ann: {},
      ben: {},
      quiet: { profilePublic: false },
      both: {},
      one: {},
      refused: {},
      blocked: {},
      hidden: { profilePublic: false },
      bot: { isBot: true },
      banned: { suspendedAt: new Date() },
      back: { suspendedAt: new Date(0), suspendedUntil: new Date(1) },
      throughQuiet: {},
      waiting: {},
    };
    for (const [name, extra] of Object.entries(people))
      await prisma.user.create({
        data: { id: id(name), username: id(name), email: `${id(name)}@example.invalid`, ...extra },
      });
    const ties = [
      ['me', 'ann', 'ACCEPTED'],
      ['ben', 'me', 'ACCEPTED'],
      ['me', 'quiet', 'ACCEPTED'],
      ['me', 'refused', 'REJECTED'],
      ['ann', 'ben', 'ACCEPTED'],
      ['ann', 'both', 'ACCEPTED'],
      ['both', 'ben', 'ACCEPTED'],
      ['one', 'ann', 'ACCEPTED'],
      ['ann', 'refused', 'ACCEPTED'],
      ['ann', 'blocked', 'ACCEPTED'],
      ['ann', 'hidden', 'ACCEPTED'],
      ['ann', 'bot', 'ACCEPTED'],
      ['ann', 'banned', 'ACCEPTED'],
      ['ben', 'back', 'ACCEPTED'],
      ['quiet', 'throughQuiet', 'ACCEPTED'],
      ['ann', 'waiting', 'PENDING'],
    ] as const;
    for (const [from, to, status] of ties)
      await prisma.friendship.create({
        data: { requesterId: id(from), addresseeId: id(to), status },
      });
    await prisma.userBlock.create({ data: { blockerId: id('blocked'), blockedId: id('me') } });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { endsWith: tag } } });
  });

  it('puts friends in common first, and leaves out everyone who should not be named', async () => {
    const found = await friendsOfFriends(id('me'), ['ann', 'ben', 'quiet'].map(id));
    expect(found[0]).toMatchObject({ userId: id('both'), through: [id('ann'), id('ben')] });
    expect(
      found
        .slice(1)
        .map((player) => player.userId)
        .sort(),
    ).toEqual([id('back'), id('one')]);
    expect(await friendsOfFriends(id('me'), [])).toEqual([]);
  });
});
