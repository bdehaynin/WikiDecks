/** Opt-in: point MODERATION_TEST_DATABASE_URL at an isolated disposable branch. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import {
  forgetOldReports,
  removeReported,
  reportPlayer,
  reportQueue,
  searchPlayers,
} from './reports';
import { contactAllowed } from './social';
import { isSuspendedNow } from './suspended-now';
import { liftSuspension, suspendPlayer } from './suspensions';
import { battleAction, challengeFriend } from './wiki-battles';

vi.mock('server-only', () => ({}));
const email = vi.hoisted(() => vi.fn());
vi.mock('./email', () => ({ sendEmail: email }));
vi.mock('./web-push', () => ({ sendWebPush: vi.fn() }));

describe.skipIf(!process.env.MODERATION_TEST_DATABASE_URL)(
  'moderation with real PostgreSQL',
  () => {
    const tag = randomUUID().slice(0, 8);
    const ids: Record<string, string> = {};
    const [boss, bad, good, other] = ['boss', 'bad', 'good', 'other'] as const;
    const id = (name: string) => ids[name]!;
    let guildId = '';
    let guildMessageId = '';

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.MODERATION_TEST_DATABASE_URL;
      // One alert an hour: an earlier run must not swallow this one's.
      await prisma.rateLimitHit.deleteMany();
      vi.stubEnv('MODERATOR_EMAILS', `${tag}-boss@example.invalid`);
      for (const name of [boss, bad, good, other]) {
        const user = await prisma.user.create({
          data: {
            username: `${name}${tag}`,
            email: `${tag}-${name}@example.invalid`,
            emailVerifiedAt: new Date(),
            bio: `Bio of ${name}`,
          },
          select: { id: true },
        });
        ids[name] = user.id;
      }
      const guild = await prisma.guild.create({
        data: {
          name: `Guild ${tag}`,
          tag: tag.slice(0, 5),
          leaderId: id(bad),
          members: { create: [{ userId: id(bad), role: 'LEADER' }, { userId: id(good) }] },
          messages: { create: { authorId: id(bad), content: 'Something rude' } },
        },
        select: { id: true, messages: { select: { id: true } } },
      });
      guildId = guild.id;
      guildMessageId = guild.messages[0]!.id;
      await prisma.directMessage.create({
        data: { senderId: id(bad), receiverId: id(good), content: 'Something ruder' },
      });
      await prisma.directMessage.create({
        data: { senderId: id(bad), receiverId: id(other), content: 'Between them only' },
      });
    });
    afterAll(async () => {
      vi.unstubAllEnvs();
      await prisma.user.deleteMany({ where: { id: { in: Object.values(ids) } } });
      await prisma.$disconnect();
    });

    it('copies what the reporter could see, and nothing else', async () => {
      const dm = { target: { context: 'message', userId: id(bad) }, reason: 'insults', note: null };
      expect(await reportPlayer(id(good), dm as never)).toBe('ok');
      expect(await reportPlayer(id(good), dm as never)).toBe('already');
      const chat = {
        target: { context: 'guild_message', messageId: guildMessageId },
        reason: 'insults',
        note: null,
      } as const;
      // Not a member of that guild: the message does not exist for them.
      expect(await reportPlayer(id(other), chat)).toBe('not_found');
      expect(await reportPlayer(id(good), chat)).toBe('ok');
      expect(await reportPlayer(id(bad), chat)).toBe('self');

      const { waiting } = await reportQueue();
      const mine = waiting.filter((report) => report.reported.id === id(bad));
      expect(mine).toHaveLength(2);
      const said = JSON.stringify(mine.map((report) => report.evidence));
      expect(said).toContain('Something ruder');
      expect(said).toContain('Something rude"');
      expect(said).not.toContain('Between them only');
      // The alert says that something waits, never what.
      expect(email).toHaveBeenCalled();
      expect(JSON.stringify(email.mock.calls)).not.toContain('Something rude');
    });

    it('settles everything a suspended player had under way', async () => {
      const card = await prisma.card.create({
        data: { wikiTitle: `Card ${tag}`, displayTitle: `Card ${tag}`, snippet: 'x' },
        select: { id: true },
      });
      const copies = await Promise.all(
        [0, 1].map(() =>
          prisma.userCard.create({
            data: { userId: id(bad), cardId: card.id, inAuction: true },
            select: { id: true },
          }),
        ),
      );
      const theirs = await prisma.userCard.create({
        data: { userId: id(good), cardId: card.id, inAuction: true },
        select: { id: true },
      });
      const lot = (sellerId: string, userCardId: string, more: object) =>
        prisma.auction.create({
          data: {
            sellerId,
            userCardId,
            cardId: card.id,
            startingBid: 10,
            expiresAt: new Date(Date.now() + 86_400_000),
            ...more,
          },
          select: { id: true },
        });
      const quiet = await lot(id(bad), copies[0]!.id, {});
      const wanted = await lot(id(bad), copies[1]!.id, {
        currentBid: 20,
        highestBidderId: id(good),
      });
      const leading = await lot(id(good), theirs.id, {
        currentBid: 30,
        highestBidderId: id(bad),
        proxyBidderId: id(bad),
        proxyCeiling: 90,
      });
      const trade = await prisma.trade.create({
        data: { senderId: id(good), receiverId: id(bad), senderCoins: 5 },
        select: { id: true },
      });
      await prisma.friendship.createMany({
        data: [good, other].map((name) => ({
          requesterId: id(name),
          addresseeId: id(bad),
          status: 'ACCEPTED',
        })),
      });
      // Three free cards each, or nobody can battle.
      for (const n of [1, 2, 3]) {
        await prisma.card.create({
          data: {
            wikiTitle: `Card ${tag} ${n}`,
            displayTitle: `Card ${tag} ${n}`,
            snippet: 'x',
            owners: { create: [bad, good, other].map((name) => ({ userId: id(name) })) },
          },
        });
      }
      const running = await challengeFriend(id(good), id(bad));
      await battleAction(running.id, id(bad), { action: 'accept' });
      const pending = await challengeFriend(id(other), id(bad));

      expect(
        await suspendPlayer({
          userId: id(bad),
          moderatorId: id(boss),
          reason: 'insults',
          length: 'lifted',
        }),
      ).toBe('ok');

      const auctions = await prisma.auction.findMany({
        where: { id: { in: [quiet.id, wanted.id, leading.id] } },
        select: { id: true, status: true, highestBidderId: true, proxyBidderId: true },
      });
      const auction = (which: { id: string }) => auctions.find((row) => row.id === which.id);
      expect(auction(quiet)?.status).toBe('CANCELLED');
      expect(auction(wanted)?.status).toBe('ACTIVE');
      expect(auction(leading)).toMatchObject({
        status: 'ACTIVE',
        highestBidderId: id(bad),
        proxyBidderId: null,
      });
      const back = await prisma.userCard.findUnique({ where: { id: copies[0]!.id } });
      expect(back).toMatchObject({ userId: id(bad), inAuction: false });
      expect((await prisma.trade.findUnique({ where: { id: trade.id } }))?.status).toBe(
        'CANCELLED',
      );
      const battles = await prisma.wikiBattle.findMany({
        where: { id: { in: [running.id, pending.id] } },
        select: { id: true, status: true },
      });
      expect(battles.find((row) => row.id === pending.id)?.status).toBe('cancelled');
      expect((await battleAction(running.id, id(good), { action: 'read' })).winnerId).toBe(
        id(good),
      );

      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { leaderId: true, members: { select: { userId: true, role: true } } },
      });
      expect(guild?.leaderId).toBe(id(good));
      expect(guild?.members).toContainEqual({ userId: id(bad), role: 'MEMBER' });

      expect(await isSuspendedNow(id(bad))).toBe(true);
      expect(await contactAllowed(id(good), id(bad), 'message')).toMatchObject({ status: 403 });
      expect(email.mock.calls.at(-1)?.[0].text).toContain('for insults or harassment');
      const { waiting, closed } = await reportQueue();
      expect(waiting.some((report) => report.reported.id === id(bad))).toBe(false);
      expect(
        closed.filter((report) => report.reported.id === id(bad)).map((report) => report.outcome),
      ).toEqual(['suspended', 'suspended']);
      await prisma.card.deleteMany({ where: { wikiTitle: { startsWith: `Card ${tag}` } } });
    });

    it('never suspends a moderator or oneself', async () => {
      const order = { reason: 'hate', length: 'day' } as const;
      expect(await suspendPlayer({ ...order, userId: id(boss), moderatorId: id(good) })).toBe(
        'protected',
      );
      expect(await suspendPlayer({ ...order, userId: id(good), moderatorId: id(good) })).toBe(
        'protected',
      );
      expect(await suspendPlayer({ ...order, userId: 'nobody', moderatorId: id(boss) })).toBe(
        'not_found',
      );
    });

    it('still removes what was written, then gives the account back', async () => {
      const { closed } = await reportQueue();
      const chat = closed.find(
        (report) => report.context === 'guild_message' && report.reported.id === id(bad),
      )!;
      expect(await removeReported(chat.id, id(boss))).toBe('ok');
      expect(await prisma.guildMessage.findUnique({ where: { id: guildMessageId } })).toBeNull();

      expect(await liftSuspension(id(bad), id(boss))).toBe('ok');
      expect(await liftSuspension(id(bad), id(boss))).toBe('not_suspended');
      expect(await isSuspendedNow(id(bad))).toBe(false);
      const [player] = await searchPlayers(`${tag}-BAD@example.invalid`);
      expect(player?.moderationActions.map((entry) => entry.action)).toEqual([
        'lift',
        'remove',
        'suspend',
      ]);
    });

    it('resets a profile or a guild name to a neutral one', async () => {
      for (const target of [
        { context: 'profile', userId: id(bad) },
        { context: 'guild', guildId },
      ] as const) {
        expect(await reportPlayer(id(other), { target, reason: 'name', note: 'Look' })).toBe('ok');
        const report = await prisma.report.findFirstOrThrow({
          where: { reporterId: id(other), context: target.context },
        });
        expect(await removeReported(report.id, id(boss))).toBe('ok');
      }
      const player = await prisma.user.findUniqueOrThrow({ where: { id: id(bad) } });
      expect(player.username).not.toContain(tag);
      expect(player.bio).toBeNull();
      const guild = await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });
      expect(guild.name).not.toContain(tag);
    });

    it('forgets reports a year after they were answered', async () => {
      const mine = { reportedId: id(bad), closedAt: { not: null } };
      const before = await prisma.report.count({ where: mine });
      expect(before).toBeGreaterThan(0);
      await forgetOldReports();
      expect(await prisma.report.count({ where: mine })).toBe(before);
      await forgetOldReports(new Date(Date.now() + 366 * 86_400_000));
      expect(await prisma.report.count({ where: mine })).toBe(0);
    });
  },
);
