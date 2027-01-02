/** Opt-in: point GUILD_LIST_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { getGuildDetail, listGuilds } from './guilds';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.GUILD_LIST_TEST_DATABASE_URL)('the list of guilds', () => {
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `${name}-${tag}`;
  const guilds = { Busy: ['stranger'], Solo: ['ann'], Pair: ['ben', 'cal'], Bots: ['robot'] };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.GUILD_LIST_TEST_DATABASE_URL;
    for (const name of ['me', 'ann', 'ben', 'cal', 'robot', 'stranger'])
      await prisma.user.create({
        data: {
          id: id(name),
          username: id(name),
          email: `${id(name)}@example.invalid`,
          isBot: name === 'robot',
        },
      });
    for (const friend of ['ann', 'ben', 'cal', 'robot'])
      await prisma.friendship.create({
        data: { requesterId: id(friend), addresseeId: id('me'), status: 'ACCEPTED' },
      });
    for (const [name, members] of Object.entries(guilds))
      await prisma.guild.create({
        data: {
          id: id(name),
          name: id(name),
          tag: randomUUID().slice(0, 4).toUpperCase(),
          leaderId: id(members[0]!),
          members: { create: members.map((member) => ({ userId: id(member) })) },
        },
      });
    await prisma.guildActivity.create({
      data: {
        guildId: id('Busy'),
        userId: id('stranger'),
        kind: 'BATTLE',
        sourceKey: id('win'),
        points: 50,
      },
    });
  });

  afterAll(async () => {
    await prisma.guild.deleteMany({ where: { id: { endsWith: tag } } });
    await prisma.user.deleteMany({ where: { id: { endsWith: tag } } });
  });

  it('starts with the guilds of friends, each guild once, and names them', async () => {
    const mine = (await listGuilds('', id('me'))).guilds.filter((g) => g.id.endsWith(tag));
    expect(mine.slice(0, 3).map((g) => [g.id, g.friends])).toEqual([
      [id('Pair'), [id('ben'), id('cal')]],
      [id('Solo'), [id('ann')]],
      [id('Busy'), undefined],
    ]);
    expect(mine).toHaveLength(4);
    const everyone = (await listGuilds('')).guilds.filter((g) => g.id.endsWith(tag));
    expect(everyone[0]?.id).toBe(id('Busy'));
    expect(everyone.some((g) => g.friends)).toBe(false);
  });

  it('keeps the order of a search, and still names the friends', async () => {
    const found = (await listGuilds(tag, id('me'))).guilds;
    expect(found[0]?.id).toBe(id('Busy'));
    expect(found.find((g) => g.id === id('Solo'))?.friends).toEqual([id('ann')]);
  });

  it('names private members to the guild and to friends only', async () => {
    await prisma.user.updateMany({
      where: { id: { in: [id('ben'), id('cal')] } },
      data: { profilePublic: false },
    });
    const seenBy = async (viewer: string | null) => {
      const detail = await getGuildDetail(id('Pair'), viewer);
      if ('error' in detail) throw new Error(detail.error);
      return [detail.guild.memberCount, detail.guild.roster.map((member) => member.userId)];
    };
    expect(await seenBy(null)).toEqual([2, []]);
    expect(await seenBy(id('stranger'))).toEqual([2, []]);
    expect(await seenBy(id('me'))).toEqual([2, [id('ben'), id('cal')]]);
    expect(await seenBy(id('ben'))).toEqual([2, [id('ben'), id('cal')]]);
  });
});
