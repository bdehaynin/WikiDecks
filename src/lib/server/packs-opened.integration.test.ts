/** Opt-in: point PACKS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { claimGuestPack, hashGuestPackToken } from './guest-pack-claim';
import { commitThemedPurchase } from './themed-pack-purchase';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.PACKS_TEST_DATABASE_URL)('opened packs with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  let userId = '';
  const opened = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).packsOpened;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.PACKS_TEST_DATABASE_URL;
    const user = await prisma.user.create({
      data: { username: `packs${tag}`, email: `${tag}@example.invalid`, coins: 250 },
      select: { id: true },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.card.deleteMany({ where: { wikiTitle: `Packs ${tag}` } });
    await prisma.$disconnect();
  });

  it('starts a new account at 0 and counts the pack opened before signing up once', async () => {
    expect(await opened()).toBe(0);
    const card = await prisma.card.create({
      data: { wikiTitle: `Packs ${tag}`, displayTitle: tag, snippet: 'x' },
      select: { id: true },
    });
    const token = tag.padEnd(43, 'a');
    await prisma.guestPack.create({
      data: { tokenHash: hashGuestPackToken(token), cardIds: [card.id], shiny: [false] },
    });
    await Promise.all([claimGuestPack(userId, token), claimGuestPack(userId, token)]);
    expect(await opened()).toBe(1);
  });

  it('counts every pack bought at the same moment, and none that was refused', async () => {
    const buy = () =>
      commitThemedPurchase(userId, { slug: `test-${tag}`, cost: 100 }, randomUUID(), [], []);
    const results = await Promise.all([buy(), buy(), buy()]);
    expect(results.map((result) => result.kind).sort()).toEqual(['insufficient', 'ok', 'ok']);
    expect(await opened()).toBe(3);
  });
});
