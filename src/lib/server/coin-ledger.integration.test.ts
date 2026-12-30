/** Opt-in: point COINS_TEST_DATABASE_URL at an isolated disposable branch. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import { coinHistory, coinTotals } from './coin-ledger';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.COINS_TEST_DATABASE_URL)('coin record with real PostgreSQL', () => {
  const userIds: string[] = [];

  async function player(extra: { coins?: number; isBot?: boolean } = {}) {
    const name = `c${randomUUID().slice(0, 12)}`;
    const user = await prisma.user.create({
      data: { username: name, email: `${name}@example.invalid`, ...extra },
      select: { id: true, username: true },
    });
    userIds.push(user.id);
    return user;
  }
  const rows = (userId: string) =>
    prisma.coinMovement.findMany({
      where: { userId },
      orderBy: { id: 'asc' },
      select: { delta: true, balance: true, reason: true, ref: true },
    });

  beforeAll(() => {
    process.env.DATABASE_URL = process.env.COINS_TEST_DATABASE_URL;
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  it('files each change with its reason, and empties the note', async () => {
    const { id, username } = await player({ coins: 100 });
    await prisma.user.update({
      where: { id },
      data: { coins: { increment: 25 }, coinReason: coinReason('trade', 'a:b') },
    });
    await prisma.user.updateMany({
      where: { id, coins: { gte: 5 } },
      data: { coins: { decrement: 5 } },
    });
    expect(await rows(id)).toEqual([
      { delta: 100, balance: 100, reason: 'opening', ref: null },
      { delta: 25, balance: 125, reason: 'trade', ref: 'a:b' },
      { delta: -5, balance: 120, reason: 'unlabelled', ref: null },
    ]);
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.coinReason).toBeNull();
    const history = await coinHistory(username.toUpperCase());
    expect(history?.movements[0]).toMatchObject({ delta: -5, balance: 120 });
    expect((await coinTotals()).find((row) => row.reason === 'trade')?.received).toBeGreaterThan(0);
  });

  it('writes nothing for an undone change, a change of nothing or a bot', async () => {
    const { id } = await player();
    await prisma.user.update({
      where: { id },
      data: { coins: { increment: 0 }, coinReason: coinReason('recycle') },
    });
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id }, data: { coins: { increment: 9 } } });
        throw new Error('undone');
      }),
    ).rejects.toThrow('undone');
    const bot = await player({ coins: 50, isBot: true });
    await prisma.user.update({ where: { id: bot.id }, data: { coins: { increment: 9 } } });
    expect([...(await rows(id)), ...(await rows(bot.id))]).toEqual([]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).coinReason).toBeNull();
  });

  it('adds up to the balance when many changes land at once', async () => {
    const { id } = await player({ coins: 1000 });
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        prisma.user.update({
          where: { id },
          data: { coins: { increment: i % 2 ? 7 : -3 }, coinReason: coinReason('battle', `${i}`) },
        }),
      ),
    );
    const moves = await rows(id);
    const { coins } = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(moves).toHaveLength(41);
    expect(moves.reduce((sum, move) => sum + move.delta, 0)).toBe(coins);
    expect(moves.at(-1)!.balance).toBe(coins);
  });

  it('goes away with the account', async () => {
    const { id } = await player({ coins: 10 });
    await prisma.user.delete({ where: { id } });
    expect(await rows(id)).toEqual([]);
  });
});
