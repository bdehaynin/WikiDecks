/** Opt-in: point GUILD_ASKS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { giftDayKey } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { guildAsks } from './guild-asks';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.GUILD_ASKS_TEST_DATABASE_URL)('cards guildmates ask for', () => {
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `${name}-${tag}`;
  const copies = (card: string, states: { isFavorite?: boolean; inAuction?: boolean }[]) =>
    prisma.userCard.createMany({
      data: states.map((state) => ({ userId: id('me'), cardId: id(card), ...state })),
    });
  const ask = (name: string, card: string) =>
    prisma.guildWishlist.create({
      data: { guildId: id('guild'), userId: id(name), cardId: id(card) },
    });
  const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.GUILD_ASKS_TEST_DATABASE_URL;
    const names = ['me', 'ann', 'bob', 'cid', 'dan'];
    await prisma.user.createMany({
      data: names.map((name) => ({
        id: id(name),
        username: id(name),
        email: `${id(name)}@example.invalid`,
      })),
    });
    for (const name of ['moon', 'sun', 'mars', 'venus'])
      await prisma.card.create({
        data: { id: id(name), wikiTitle: id(name), displayTitle: name, snippet: '' },
      });
    await prisma.guild.create({
      data: { id: id('guild'), name: id('guild'), tag: tag.slice(0, 5), leaderId: id('me') },
    });
    await prisma.guildMember.createMany({
      data: names.map((name) => ({ guildId: id('guild'), userId: id(name) })),
    });
    await copies('moon', [{}, {}]);
    // The only copy stays, and so do favorites and copies at auction.
    await copies('sun', [{}]);
    await copies('mars', [{ isFavorite: true }, { inAuction: true }]);
    await copies('venus', [{ isFavorite: true }, {}]);
  });

  afterAll(async () => {
    await prisma.guild.deleteMany({ where: { id: id('guild') } });
    await prisma.user.deleteMany({ where: { id: { endsWith: tag } } });
    await prisma.card.deleteMany({ where: { id: { endsWith: tag } } });
  });

  it('counts only the requests the player has a spare for', async () => {
    await ask('bob', 'sun');
    await ask('cid', 'mars');
    await ask('me', 'moon');
    expect(await guildAsks(id('me'), lastWeek)).toBeNull();

    await ask('ann', 'moon');
    await ask('dan', 'venus');
    expect(await guildAsks(id('me'), lastWeek)).toMatchObject({
      count: 2,
      latest: { title: 'venus', username: id('dan') },
    });
    expect(await guildAsks(id('me'), new Date(Date.now() + 60_000))).toBeNull();
  });

  it('leaves out who got a gift today, and a spare held elsewhere', async () => {
    await prisma.guildGiftReceipt.create({ data: { userId: id('dan'), day: giftDayKey() } });
    expect(await guildAsks(id('me'), lastWeek)).toMatchObject({
      count: 1,
      latest: { title: 'moon' },
    });
    const spares = await prisma.userCard.findMany({
      where: { userId: id('me'), cardId: id('moon') },
    });
    // Both are fielded in a battle.
    const { id: battle } = await prisma.wikiBattle.create({
      data: {
        challengerId: id('me'),
        opponentId: id('bob'),
        status: 'active',
        cardIds: spares.map((copy) => copy.id),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        state: {},
      },
    });
    expect(await guildAsks(id('me'), lastWeek)).toBeNull();
    await prisma.wikiBattle.delete({ where: { id: battle } });
    expect(await guildAsks(id('me'), lastWeek)).not.toBeNull();

    await prisma.user.update({
      where: { id: id('me') },
      data: { showcaseCards: spares.map((copy) => copy.id) },
    });
    expect(await guildAsks(id('me'), lastWeek)).toBeNull();
  });
});
