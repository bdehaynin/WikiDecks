/** Opt-in: point PACKS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { friendsFeed } from './friends-feed';
import { recordPackOpening } from './guild-activity';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.PACKS_TEST_DATABASE_URL)('friends feed with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  let userId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.PACKS_TEST_DATABASE_URL;
    const user = await prisma.user.create({
      data: { username: `feed${tag}`, email: `${tag}@example.invalid` },
      select: { id: true },
    });
    userId = user.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.card.deleteMany({ where: { wikiTitle: { startsWith: `Feed ${tag}` } } });
    await prisma.$disconnect();
  });

  it('lists the big pulls of a free pack, and nothing received another way', async () => {
    const card = (name: string, rarity: 'LEGENDARY' | 'COMMON', isSensitive = false) =>
      prisma.card.create({
        data: {
          wikiTitle: `Feed ${tag} ${name}`,
          displayTitle: name,
          snippet: 'x',
          rarity,
          isSensitive,
        },
        select: { id: true },
      });
    const big = await card('big', 'LEGENDARY');
    const small = await card('small', 'COMMON');
    const hidden = await card('hidden', 'LEGENDARY', true);
    const traded = await card('traded', 'LEGENDARY');
    await prisma.userCard.create({
      data: { userId, cardId: traded.id, acquiredAt: new Date(Date.now() - 60_000) },
    });
    await prisma.$transaction(async (tx) => {
      await tx.userCard.createMany({
        data: [big, small, hidden].map(({ id }) => ({ userId, cardId: id })),
      });
      await recordPackOpening(tx, userId);
    });
    const items = await friendsFeed(userId);
    expect(items.map((item) => item.subject)).toEqual(['big']);
  });

  it('keeps the battles won in view after an evening of group battles', async () => {
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const row = (sourceKey: string, points: number, createdAt: Date) => ({
      userId,
      kind: 'BATTLE' as const,
      sourceKey: `${sourceKey}:${tag}`,
      points,
      createdAt,
    });
    await prisma.playerActivity.createMany({
      data: [
        row('wikibattle:before', 15, at(120)),
        // Took part in 45 groups since, and came first in one.
        ...Array.from({ length: 45 }, (_, n) => row(`group:${n}`, 5, at(n + 1))),
        row('group:first', 15, at(90)),
      ],
    });
    const wins = (await friendsFeed(userId)).filter((item) => item.kind === 'win');
    expect(wins.map((item) => item.verb)).toEqual(['won a group battle', 'won a 1v1 battle']);
  });
});
