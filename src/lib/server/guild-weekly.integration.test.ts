/** Opt-in: point GUILD_WEEKLY_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { guildWeek } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { lastWeekWinners, settleGuildWeek } from './guild-weekly';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.GUILD_WEEKLY_TEST_DATABASE_URL)(
  'the weekly guild rewards with real PostgreSQL',
  () => {
    const tag = randomUUID().slice(0, 6);
    const players = new Map<string, string>();
    const guilds = new Map<string, string>();
    // A week nobody plays in, so only these guilds are on the board.
    const week = guildWeek(Date.UTC(2031, 4, 14));
    const monday = week.end.getTime() + 60_000;
    const coins = async () => {
      const rows = await prisma.user.findMany({
        where: { id: { in: [...players.values()] } },
        select: { username: true, coins: true },
      });
      return Object.fromEntries(rows.map((row) => [row.username.slice(0, -tag.length), row.coins]));
    };

    async function player(name: string, data: { isBot?: boolean; guildScoringDisabled?: boolean }) {
      const user = await prisma.user.create({
        data: { username: name + tag, email: `${name}${tag}@example.invalid`, coins: 0, ...data },
        select: { id: true },
      });
      players.set(name, user.id);
      return user.id;
    }

    /** A guild, its members now, and the points each player brought that week. */
    async function guild(
      name: string,
      members: string[],
      points: Record<string, number>,
      createdAt = week.start,
    ) {
      const { id } = await prisma.guild.create({
        data: {
          name: name + tag,
          tag: `${name[0]}${tag}`.slice(0, 5),
          leaderId: players.get(members[0]!)!,
          members: { create: members.map((member) => ({ userId: players.get(member)! })) },
          activities: {
            create: Object.entries(points).map(([member, count]) => ({
              userId: players.get(member)!,
              kind: 'GIFT',
              points: count,
              sourceKey: `${tag}:${name}:${member}`,
              createdAt,
            })),
          },
        },
        select: { id: true },
      });
      guilds.set(name, id);
    }

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.GUILD_WEEKLY_TEST_DATABASE_URL;
      for (const name of ['a1', 'a2', 'a3', 'left', 'b1', 'b2', 'b3', 'c1', 'c2', 'd1', 'd2', 'd3'])
        await player(name, {});
      await player('bot', { isBot: true });
      await player('off', { guildScoringDisabled: true });
      // a3 brought nothing; `left` scored, then left; `off` may not score.
      await guild('alpha', ['a1', 'a2', 'a3'], { a1: 300, a2: 1, left: 50, off: 9_000 });
      await guild('bravo', ['b1', 'b2', 'b3'], { b1: 200, b2: 100 });
      // The best score, but only two people and a player run by the game.
      await guild('charlie', ['c1', 'c2', 'bot'], { c1: 5_000, bot: 500 });
      // Scored just after the week closed.
      await guild('delta', ['d1', 'd2', 'd3'], { d1: 8_000 }, week.end);
    });

    afterAll(async () => {
      await prisma.guild.deleteMany({ where: { id: { in: [...guilds.values()] } } });
      await prisma.guildSeason.deleteMany({ where: { month: `week:${week.key}` } });
      await prisma.user.deleteMany({ where: { id: { in: [...players.values()] } } });
      await prisma.$disconnect();
    });

    it('pays each place once, even when the Monday and the daily job run together', async () => {
      const runs = await Promise.all([
        settleGuildWeek(monday),
        settleGuildWeek(monday),
        settleGuildWeek(monday + 1_000),
      ]);
      expect(runs.filter((run) => !run.alreadySettled)).toHaveLength(1);
      expect(runs.find((run) => !run.alreadySettled)?.payouts).toEqual([
        { guildId: guilds.get('alpha'), place: 1, coins: 100, members: 3 },
        { guildId: guilds.get('bravo'), place: 2, coins: 50, members: 2 },
      ]);
      expect(await lastWeekWinners(monday)).toEqual([
        { guildId: guilds.get('alpha'), name: `alpha${tag}`, place: 1, coins: 100 },
        { guildId: guilds.get('bravo'), name: `bravo${tag}`, place: 2, coins: 50 },
      ]);
      // Before that week is settled, nobody is named.
      expect(await lastWeekWinners(week.start.getTime())).toEqual([]);
      const nothing = { a3: 0, b3: 0, c1: 0, c2: 0, bot: 0, off: 0, d1: 0, d2: 0, d3: 0 };
      const paid = { a1: 100, a2: 100, left: 100, b1: 50, b2: 50 };
      expect(await coins()).toEqual({ ...paid, ...nothing });
      // The rest of the week, the daily job finds it settled.
      expect((await settleGuildWeek(monday + 3 * 86_400_000)).alreadySettled).toBe(true);
      expect(await coins()).toEqual({ ...paid, ...nothing });
    });
  },
);
