/** Opt-in: point TRADE_MATCHES_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { prisma } from '@/lib/prisma';
import { tradeMatches } from './trade-matches';

describe.skipIf(!process.env.TRADE_MATCHES_TEST_DATABASE_URL)(
  'trade matches with real PostgreSQL',
  () => {
    const tag = `match${randomUUID().slice(0, 8)}`;
    const ids = {} as Record<'me' | 'both' | 'has' | 'stranger' | 'asked', string>;
    const cards: string[] = [];

    const own = (userId: string, card: number, data: { isFavorite?: boolean } = {}) =>
      prisma.userCard.create({ data: { userId, cardId: cards[card]!, ...data } });
    const wish = (userId: string, card: number) =>
      prisma.profileWishlist.create({
        data: { userId, cardId: cards[card]!, wikiTitle: `${tag} ${card}` },
      });

    beforeAll(async () => {
      process.env.DATABASE_URL = process.env.TRADE_MATCHES_TEST_DATABASE_URL;
      for (const name of ['me', 'both', 'has', 'stranger', 'asked'] as const) {
        const user = await prisma.user.create({
          data: { username: `${tag}-${name}`, email: `${tag}-${name}@example.invalid` },
          select: { id: true },
        });
        ids[name] = user.id;
        if (name !== 'me' && name !== 'stranger')
          await prisma.friendship.create({
            data: { requesterId: user.id, addresseeId: ids.me, status: 'ACCEPTED' },
          });
      }
      for (let n = 0; n < 5; n += 1) {
        const card = await prisma.card.create({
          data: {
            wikiTitle: `${tag} ${n}`,
            displayTitle: `Card ${n}`,
            snippet: 'x',
            rarity: 'COMMON',
            pageviews: n * 100,
          },
          select: { id: true },
        });
        cards.push(card.id);
      }
      // The copies first: a card that arrives takes its wish off the list.
      for (const friend of ['both', 'has', 'asked', 'stranger'] as const) {
        await own(ids[friend], 0);
        if (friend !== 'both') await own(ids[friend], 1);
      }
      // Kept as a favorite, so not for trade.
      await own(ids.has, 2, { isFavorite: true });
      await own(ids.me, 3);
      await own(ids.me, 4, { isFavorite: true });
      for (const card of [0, 1, 2]) await wish(ids.me, card);
      for (const card of [3, 4]) await wish(ids.both, card);
      await prisma.trade.create({ data: { senderId: ids.asked, receiverId: ids.me } });
    });

    afterAll(async () => {
      await prisma.user.deleteMany({ where: { username: { startsWith: tag } } });
      await prisma.card.deleteMany({ where: { wikiTitle: { startsWith: tag } } });
      await prisma.$disconnect();
    });

    it('puts a swap that suits both first, and leaves out favorites and waiting offers', async () => {
      expect(await tradeMatches(ids.me)).toMatchObject([
        {
          userId: ids.both,
          theyHave: { count: 1, title: 'Card 0' },
          theyWant: { count: 1, title: 'Card 3' },
        },
        { userId: ids.has, theyHave: { count: 2, title: 'Card 1' }, theyWant: null },
      ]);
    });

    it('shows the same swap from the other side, and nothing to a stranger', async () => {
      expect(await tradeMatches(ids.both)).toMatchObject([
        { userId: ids.me, theyHave: { title: 'Card 3' }, theyWant: { title: 'Card 0' } },
      ]);
      expect(await tradeMatches(ids.stranger)).toEqual([]);
    });
  },
);
