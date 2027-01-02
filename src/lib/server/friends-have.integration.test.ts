/** Opt-in: point FRIENDS_HAVE_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { friendsFinds, friendsWantingCard, friendsWithCard } from './friends-have';
import { listWishlist } from './wishlist';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.FRIENDS_HAVE_TEST_DATABASE_URL)('friends who have a card', () => {
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `${name}-${tag}`;
  const copy = (
    owner: string,
    card: string,
    state: { isFavorite?: boolean; inAuction?: boolean; isShiny?: boolean } = {},
  ) =>
    prisma.userCard.create({
      data: {
        id: id(`${owner}-${card}-${randomUUID().slice(0, 4)}`),
        userId: id(owner),
        cardId: id(card),
        ...state,
      },
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.FRIENDS_HAVE_TEST_DATABASE_URL;
    for (const name of ['me', 'asked', 'asker', 'waiting', 'stranger'])
      await prisma.user.create({
        data: { id: id(name), username: id(name), email: `${id(name)}@example.invalid` },
      });
    for (const name of ['moon', 'sun', 'mars', 'mine'])
      await prisma.card.create({
        data: { id: id(name), wikiTitle: id(name), displayTitle: name, snippet: '' },
      });
    const friends = [
      ['me', 'asked', 'ACCEPTED'],
      ['asker', 'me', 'ACCEPTED'],
      ['me', 'waiting', 'PENDING'],
    ] as const;
    for (const [from, to, status] of friends)
      await prisma.friendship.create({
        data: { requesterId: id(from), addresseeId: id(to), status },
      });
    await copy('asked', 'moon', { isShiny: true });
    await copy('asked', 'moon');
    await copy('asker', 'moon');
    await copy('waiting', 'moon');
    await copy('stranger', 'moon');
    // Nobody can trade a favorite or a copy at auction.
    await copy('asked', 'sun', { isFavorite: true });
    await copy('asker', 'sun', { inAuction: true });
    await copy('stranger', 'mars');
    await copy('asked', 'mine');
    await copy('me', 'mine');
    // Last: a new copy removes its card from the wishlist, but an owned card can be wished for.
    await prisma.profileWishlist.createMany({
      data: ['moon', 'sun', 'mars', 'mine'].map((name) => ({
        userId: id('me'),
        cardId: id(name),
        wikiTitle: id(name),
      })),
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { endsWith: tag } } });
    await prisma.card.deleteMany({ where: { id: { endsWith: tag } } });
  });

  it('names each friend once, with their plain copy, and no one who cannot trade it', async () => {
    const found = await friendsWithCard(id('me'), id('moon'));
    expect(found.map((friend) => friend.userId).sort()).toEqual([id('asked'), id('asker')]);
    expect(found.some((friend) => friend.isShiny)).toBe(false);
    expect(await friendsWithCard(id('me'), id('sun'))).toEqual([]);
    expect(await friendsWithCard(id('me'), id('mars'))).toEqual([]);
  });

  it('filters the wishlist to cards a friend could trade and the player still lacks', async () => {
    const all = await listWishlist(id('me'), { withLots: true });
    expect([all.total, all.friendsHave]).toEqual([4, 1]);
    const some = await listWishlist(id('me'), { withLots: true, friendsHave: true });
    expect(some.cards.map((card) => card.displayTitle)).toEqual(['moon']);
    expect(some.total).toBe(1);
    const searched = { withLots: true, friendsHave: true };
    expect((await listWishlist(id('me'), { ...searched, q: 'moon' })).total).toBe(1);
    expect((await listWishlist(id('me'), { ...searched, q: 'mars' })).total).toBe(0);
  });

  it('names the friends who wish for a card the player can give, with the copy to offer', async () => {
    await prisma.profileWishlist.createMany({
      data: ['asker', 'asked', 'waiting', 'stranger'].map((name) => ({
        userId: id(name),
        cardId: id('mine'),
        wikiTitle: id('mine'),
      })),
    });
    const copyOfMine = await prisma.userCard.findFirstOrThrow({
      where: { userId: id('me'), cardId: id('mine') },
    });
    // `asked` has the card already; the others are no friends.
    expect(await friendsWantingCard(id('me'), id('mine'))).toMatchObject([
      { userId: id('asker'), userCardId: copyOfMine.id, isShiny: false },
    ]);
    await prisma.userCard.update({ where: { id: copyOfMine.id }, data: { isFavorite: true } });
    expect(await friendsWantingCard(id('me'), id('mine'))).toEqual([]);
  });

  it('counts the wished cards friends got lately, leaving out what nobody could trade', async () => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    // Wished for after the friends got it: its window already said so.
    expect(await friendsFinds(id('me'), hourAgo)).toBeNull();
    await prisma.profileWishlist.updateMany({
      where: { userId: id('me') },
      data: { createdAt: hourAgo },
    });
    expect(await friendsFinds(id('me'), hourAgo)).toMatchObject({
      count: 1,
      latest: { cardId: id('moon'), title: 'moon' },
    });
    expect(await friendsFinds(id('me'), new Date(Date.now() + 3_600_000))).toBeNull();
    expect(await friendsFinds(id('stranger'), hourAgo)).toBeNull();
  });
});
