/** Opt-in: point CRAFTING_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { tradeUp, tradeUpBulk } from './crafting';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.CRAFTING_TEST_DATABASE_URL)('Trade up with real PostgreSQL', () => {
  const tag = `Topic ${randomUUID().slice(0, 8)}`;
  const userIds: string[] = [];
  const cardIds: Record<'common' | 'uncommon' | 'legendary', string[]> = {
    common: [],
    uncommon: [],
    legendary: [],
  };
  let copies: string[] = [];
  const me = () => userIds[0]!;
  const kept = () => prisma.userCard.count({ where: { id: { in: copies } } });
  const mine = () =>
    prisma.userCard.findMany({
      where: { userId: me() },
      select: { id: true, card: { select: { id: true, rarity: true } } },
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.CRAFTING_TEST_DATABASE_URL;
    for (const name of ['crafter', 'friend']) {
      const user = await prisma.user.create({
        data: {
          username: `${name}${tag.slice(6)}`,
          email: `${tag.slice(6)}-${name}@example.invalid`,
        },
        select: { id: true },
      });
      userIds.push(user.id);
    }
    for (const [kind, rarity, count] of [
      ['common', 'COMMON', 2],
      ['uncommon', 'PC', 3],
      ['legendary', 'LEGENDARY', 1],
    ] as const) {
      for (let n = 0; n < count; n += 1) {
        const title = `${kind} ${n} ${tag}`;
        const card = await prisma.card.create({
          data: {
            wikiTitle: title,
            displayTitle: title,
            snippet: 'x',
            rarity,
            categories: [tag],
            categoryKeys: [tag.toLowerCase()],
          },
          select: { id: true },
        });
        cardIds[kind].push(card.id);
      }
    }
  });

  beforeEach(async () => {
    await prisma.userCard.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.update({ where: { id: me() }, data: { showcaseCards: [] } });
    copies = [];
    for (let n = 0; n < 8; n += 1) {
      const row = await prisma.userCard.create({
        data: { userId: me(), cardId: cardIds.common[n % 2]! },
        select: { id: true },
      });
      copies.push(row.id);
    }
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.card.deleteMany({ where: { id: { in: Object.values(cardIds).flat() } } });
    await prisma.$disconnect();
  });

  it('turns four Commons of one topic into one Uncommon of that topic', async () => {
    const made = await tradeUp(me(), copies.slice(0, 4));
    if (made.kind !== 'ok') throw new Error(made.kind);
    expect(made).toMatchObject({ consumedCount: 4, inheritedTag: tag });
    expect(cardIds.uncommon).toContain(made.reward.id);
    expect(made.reward).toMatchObject({ rarity: 'PC', newToCollection: true });
    expect(await kept()).toBe(4);
    const rows = await mine();
    expect(rows.filter((row) => row.card.rarity === 'PC').map((row) => row.card.id)).toEqual([
      made.reward.id,
    ]);
  });

  it('pays once when the same cards are traded up twice at the same moment', async () => {
    const answers = await Promise.allSettled([
      tradeUp(me(), copies.slice(0, 4)),
      tradeUp(me(), copies.slice(0, 4)),
      tradeUpBulk(me(), copies),
    ]);
    const spent = 8 - (await kept());
    const made = (await mine()).filter((row) => row.card.rarity === 'PC').length;
    expect(made * 4).toBe(spent);
    expect(made).toBeGreaterThan(0);
    const won = answers.filter(
      (answer) => answer.status === 'fulfilled' && answer.value.kind === 'ok',
    );
    expect(won).toHaveLength(1);
  });

  it('takes nothing when a card is a favorite, on display, at auction or in an offer', async () => {
    const [first] = copies as [string];
    const asked = copies.slice(0, 4);
    const refused = async (reason: string) => {
      expect(await tradeUp(me(), asked), reason).toEqual({ kind: 'locked', reason });
      expect(await tradeUpBulk(me(), copies), reason).toEqual({ kind: 'locked', reason });
      expect(await kept()).toBe(8);
    };
    await prisma.userCard.update({ where: { id: first }, data: { isFavorite: true } });
    await refused('FAVORITE');
    await prisma.userCard.update({ where: { id: first }, data: { isFavorite: false } });

    await prisma.user.update({ where: { id: me() }, data: { showcaseCards: [first] } });
    await refused('SHOWCASE');
    await prisma.user.update({ where: { id: me() }, data: { showcaseCards: [] } });

    await prisma.userCard.update({ where: { id: first }, data: { inAuction: true } });
    await refused('IN_AUCTION');
    await prisma.userCard.update({ where: { id: first }, data: { inAuction: false } });

    const trade = await prisma.trade.create({
      data: {
        senderId: me(),
        receiverId: userIds[1]!,
        offeredCards: { create: [{ userCardId: first, side: 'SENDER' }] },
      },
      select: { id: true },
    });
    await refused('IN_TRADE');
    await prisma.trade.delete({ where: { id: trade.id } });
    expect((await tradeUp(me(), asked)).kind).toBe('ok');
  });

  it('refuses a wrong number, mixed rarities, someone else’s card and the top rarity', async () => {
    expect(await tradeUp(me(), copies.slice(0, 5))).toEqual({
      kind: 'wrong_count',
      expected: 4,
      actual: 5,
    });
    expect((await tradeUpBulk(me(), copies.slice(0, 7))).kind).toBe('wrong_count');
    const extra = async (userId: string, cardId: string) =>
      (await prisma.userCard.create({ data: { userId, cardId }, select: { id: true } })).id;
    const uncommon = await extra(me(), cardIds.uncommon[0]!);
    const legendary = await extra(me(), cardIds.legendary[0]!);
    const theirs = await extra(userIds[1]!, cardIds.common[0]!);
    const three = copies.slice(0, 3);
    expect(await tradeUp(me(), [...three, uncommon])).toEqual({ kind: 'mixed_rarity' });
    expect(await tradeUpBulk(me(), [...three, uncommon])).toEqual({ kind: 'mixed_rarity' });
    expect(await tradeUp(me(), [...three, theirs])).toEqual({ kind: 'not_owned' });
    expect(await tradeUp(me(), [...three, 'nothing'])).toEqual({ kind: 'not_found' });
    expect(await tradeUp(me(), [legendary])).toEqual({ kind: 'no_higher_tier' });
    expect(await tradeUpBulk(me(), [legendary])).toEqual({ kind: 'no_higher_tier' });
    expect(await kept()).toBe(8);
  });
});
