/** Opt-in: point REWARDS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { chestGoalFor, chestTarget } from '@/lib/guild-chest';
import { guildWeek } from '@/lib/guilds';
import { DUST_COINS } from '@/lib/card-details';
import { prisma } from '@/lib/prisma';
import { getProGiftOption } from '@/lib/pro-gifts';
import { weeklyQuests } from '@/lib/weekly-quests';
import { claimDailyCheckIn } from './daily-check-in';
import { discardCommonCards } from './discard-commons';
import { dustUserCard } from './dusting';
import { PRO_PACK_KEY } from './guild-activity';
import { claimGuildChest, guildChest } from './guild-chest';
import { grantProGift, reverseProGift } from './pro-gifts';
import { claimWeeklyQuest } from './weekly-quests';

vi.mock('server-only', () => ({}));

/** A double tap, two tabs, a retry or a message delivered twice pays once. */
describe.skipIf(!process.env.REWARDS_TEST_DATABASE_URL)('rewards asked for several times', () => {
  const tag = randomUUID().slice(0, 8);
  const [ann, bob] = [`ann-${tag}`, `bob-${tag}`] as const;
  const DAY = 86_400_000;
  const coinsOf = async (id: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id }, select: { coins: true } })).coins;
  /** A moment in the next weeks whose rules ask for `wanted`. */
  const weekWhere = (wanted: (now: number) => boolean) => {
    for (let week = 0; week < 60; week += 1) {
      const now = guildWeek(Date.now() + week * 7 * DAY).start.getTime() + DAY;
      if (wanted(now)) return now;
    }
    throw new Error('No such week.');
  };
  const atOnce = async <T>(claim: () => Promise<T>) => {
    const results = await Promise.allSettled([claim(), claim(), claim(), claim()]);
    return {
      paid: results.flatMap((one) => (one.status === 'fulfilled' ? [one.value] : [])),
      refused: results.flatMap((one) =>
        one.status === 'rejected' ? [(one.reason as { status?: number }).status] : [],
      ),
    };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.REWARDS_TEST_DATABASE_URL;
    for (const id of [ann, bob])
      await prisma.user.create({
        data: { id, username: id, email: `${id}@example.invalid`, coins: 0 },
      });
  });
  afterAll(async () => {
    await prisma.proGift.deleteMany({ where: { stripeSessionId: { contains: tag } } });
    await prisma.guild.deleteMany({ where: { leaderId: { in: [ann, bob] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ann, bob] } } });
    await prisma.card.deleteMany({ where: { wikiTitle: `Once ${tag}` } });
  });

  it('pays a finished quest once', async () => {
    const now = weekWhere((at) => weeklyQuests(at).some((quest) => quest.id === 'open_boosters'));
    const quest = weeklyQuests(now).find((one) => one.id === 'open_boosters')!;
    await expect(claimWeeklyQuest(ann, quest.id, now)).rejects.toMatchObject({ status: 400 });
    await prisma.playerActivity.createMany({
      data: Array.from({ length: quest.goal }, (_, i) => ({
        userId: ann,
        kind: 'PACK',
        points: 1,
        sourceKey: `pack:${tag}:${i}`,
        createdAt: new Date(now),
      })),
    });
    const { paid, refused } = await atOnce(() => claimWeeklyQuest(ann, quest.id, now));
    expect(paid).toHaveLength(1);
    expect(refused).toEqual([409, 409, 409]);
    expect(await coinsOf(ann)).toBe(quest.coins);
    // One quest done is not all of them: the bonus stays shut.
    await expect(claimWeeklyQuest(ann, 'bonus', now)).rejects.toMatchObject({ status: 400 });
  });

  it('pays the daily reward once a day', async () => {
    const now = new Date();
    const before = await coinsOf(bob);
    const { paid } = await atOnce(() => claimDailyCheckIn(bob, now));
    const won = paid.flatMap((one) => (one.ok ? [one.reward + one.bonus] : []));
    expect(won).toHaveLength(1);
    expect((await coinsOf(bob)) - before).toBe(won[0]);
  });

  it('pays for a recycled card once, one at a time or all Commons together', async () => {
    const card = await prisma.card.create({
      data: { wikiTitle: `Once ${tag}`, displayTitle: tag, snippet: 'x', rarity: 'COMMON' },
      select: { id: true },
    });
    const copies = [0, 1, 2].map((i) => `copy-${tag}-${i}`);
    await prisma.userCard.createMany({
      data: copies.map((id) => ({ id, userId: ann, cardId: card.id })),
    });
    const before = await coinsOf(ann);
    const single = await atOnce(() => dustUserCard(ann, copies[0]!));
    expect(single.paid.filter((one) => one.kind === 'ok')).toHaveLength(1);
    expect((await coinsOf(ann)) - before).toBe(DUST_COINS);

    // Both ways at the same moment, for the two that are left.
    const now = new Date();
    await Promise.allSettled([
      discardCommonCards(ann, now, 10),
      dustUserCard(ann, copies[1]!),
      discardCommonCards(ann, now, 10),
      dustUserCard(ann, copies[2]!),
    ]);
    await discardCommonCards(ann, now, 10);
    expect(await prisma.userCard.count({ where: { userId: ann } })).toBe(0);
    expect((await coinsOf(ann)) - before).toBe(3 * DUST_COINS);
  });

  it('opens a guild chest once for each member who helped', async () => {
    const now = weekWhere((at) => chestGoalFor(at).kind === 'battles');
    const guild = await prisma.guild.create({
      data: {
        name: `Once ${tag}`,
        tag: tag.slice(0, 5),
        leaderId: bob,
        members: { create: { userId: bob } },
      },
    });
    await expect(claimGuildChest(bob, 3, now)).rejects.toMatchObject({ status: 400 });
    await expect(claimGuildChest(ann, 3, now)).rejects.toMatchObject({ status: 403 });
    await prisma.guildActivity.createMany({
      data: Array.from({ length: chestTarget(chestGoalFor(now), 1) }, (_, i) => ({
        guildId: guild.id,
        userId: bob,
        kind: 'BATTLE',
        points: 100,
        sourceKey: `duel:${tag}:${i}`,
        createdAt: new Date(now),
      })),
    });
    const before = await coinsOf(bob);
    const { paid, refused } = await atOnce(() => claimGuildChest(bob, 3, now));
    expect(paid.map((chest) => chest.coins)).toEqual([100]);
    expect(refused).toEqual([409, 409, 409]);
    expect((await coinsOf(bob)) - before).toBe(100);
  });

  it('counts the cards of a cards week as they come out of packs, kept or not', async () => {
    const now = weekWhere((at) => chestGoalFor(at).kind === 'cards');
    const guild = await prisma.guild.findFirstOrThrow({ where: { leaderId: bob } });
    await prisma.guildMember.update({ where: { userId: bob }, data: { joinedAt: new Date(0) } });
    const opened = (sourceKey: string, at: number) => ({
      userId: bob,
      kind: 'PACK',
      points: 0,
      sourceKey: `${sourceKey}${tag}:${at}`,
      createdAt: new Date(at),
    });
    await prisma.playerActivity.createMany({
      data: [opened('pack:', now), opened('pack:', now - 7 * DAY), opened(PRO_PACK_KEY, now)],
    });
    const card = await prisma.card.findFirstOrThrow({ where: { wikiTitle: `Once ${tag}` } });
    await prisma.packPurchase.create({
      data: {
        userId: bob,
        packId: 'standard',
        seed: tag,
        cost: 0,
        createdAt: new Date(now),
        cards: { create: [0, 1, 2].map((slot) => ({ cardId: card.id, slot })) },
      },
    });
    // Nothing of it is in the collection any more: 5 + 15 + 3 cards were pulled.
    expect(await prisma.userCard.count({ where: { userId: bob } })).toBe(0);
    const chest = await guildChest(guild.id, bob, now);
    expect(chest).toMatchObject({ progress: 23, contribution: 23 });
  });

  it('gives PRO once for one payment, and takes it back once', async () => {
    const months = 1;
    expect(getProGiftOption(months)).not.toBeNull();
    const session = {
      id: `cs_test_${tag}`,
      metadata: { userId: ann, recipientId: bob, months: String(months) },
      amount_total: 499,
      currency: 'usd',
    };
    const now = new Date();
    const answers = await Promise.all(
      Array.from({ length: 4 }, () => grantProGift(session as never, now)),
    );
    expect(answers.sort()).toEqual(['duplicate', 'duplicate', 'duplicate', 'granted']);
    const until = async () =>
      (await prisma.user.findUniqueOrThrow({ where: { id: bob } })).subscriptionExpiresAt;
    const days = ((await until())!.getTime() - now.getTime()) / DAY;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);

    const taken = await Promise.all(Array.from({ length: 3 }, () => reverseProGift(session.id)));
    expect(taken.filter(Boolean)).toEqual([bob]);
    expect((await until())?.getTime() ?? 0).toBeLessThanOrEqual(Date.now());
  });
});
