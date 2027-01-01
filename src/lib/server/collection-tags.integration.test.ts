/** Opt-in: point COLLECTION_TAGS_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { MAX_TAGS_PER_CARD } from '@/lib/tags';
import { bulkCollectionAction, manageCollectionTag } from './collection-tools';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.COLLECTION_TAGS_TEST_DATABASE_URL)('the tags of a collection', () => {
  const run = randomUUID().slice(0, 8);
  const [me, other] = [`tagger-${run}`, `other-${run}`] as const;
  const copies = [0, 1, 2].map((n) => `copy${n}-${run}`);
  const theirs = `theirs-${run}`;
  const tags = async () =>
    (await prisma.userCard.findMany({ where: { id: { in: copies } }, orderBy: { id: 'asc' } })).map(
      (copy) => [...copy.tags].sort(),
    );
  const tagged = (id: string, list: string[]) =>
    prisma.userCard.update({ where: { id }, data: { tags: list } });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.COLLECTION_TAGS_TEST_DATABASE_URL;
    for (const id of [me, other])
      await prisma.user.create({ data: { id, username: id, email: `${id}@example.invalid` } });
    await prisma.card.create({
      data: { id: run, wikiTitle: `Tags ${run}`, displayTitle: `Tags ${run}`, snippet: 'x' },
    });
  });
  beforeEach(async () => {
    await prisma.userTagColor.deleteMany({ where: { userId: me } });
    await prisma.userCard.deleteMany({ where: { cardId: run } });
    await prisma.userCard.createMany({
      data: [
        ...copies.map((id) => ({ id, userId: me, cardId: run, tags: [] as string[] })),
        { id: theirs, userId: other, cardId: run, tags: ['Space'] },
      ],
    });
  });
  afterAll(async () => {
    await prisma.userCard.deleteMany({ where: { cardId: run } });
    await prisma.card.deleteMany({ where: { id: run } });
    await prisma.user.deleteMany({ where: { id: { in: [me, other] } } });
  });

  it('adds a tag once to my own copies only, whatever its capitals', async () => {
    await tagged(copies[0]!, ['space']);
    const done = await bulkCollectionAction(me, [...copies, theirs], 'add-tag', '  Space ');
    expect(done).toMatchObject({ updated: 2, skipped: 2, coinsCredited: 0 });
    expect(await tags()).toEqual([['space'], ['Space'], ['Space']]);
    const other = await prisma.userCard.findUniqueOrThrow({ where: { id: theirs } });
    expect(other.tags).toEqual(['Space']);
  });

  it('leaves a copy that already holds every tag it can', async () => {
    const full = Array.from({ length: MAX_TAGS_PER_CARD }, (_, n) => `t${n}`);
    await tagged(copies[0]!, full);
    await tagged(copies[1]!, full.slice(1));
    await bulkCollectionAction(me, copies, 'add-tag', 'One more');
    expect((await tags()).map((list) => list.includes('One more'))).toEqual([false, true, true]);
  });

  it('takes a tag off, and only that one', async () => {
    await tagged(copies[0]!, ['Space', 'Cats']);
    await tagged(copies[1]!, ['Cats']);
    const done = await bulkCollectionAction(me, copies, 'remove-tag', 'SPACE');
    expect(done.updated).toBe(1);
    expect(await tags()).toEqual([['Cats'], ['Cats'], []]);
  });

  it('renames a tag on every card, keeps its color, and refuses a name in use', async () => {
    await manageCollectionTag(me, 'create', 'Space', null, '#FF0000');
    await manageCollectionTag(me, 'create', 'Cats', null, '#00ff00');
    await tagged(copies[0]!, ['Space', 'Cats']);
    await tagged(copies[1]!, ['space']);
    await expect(manageCollectionTag(me, 'rename', 'Space', 'cats', null)).rejects.toThrow(
      'already exists',
    );
    await expect(manageCollectionTag(me, 'create', 'SPACE', null, '#123456')).rejects.toThrow(
      'already exists',
    );
    await manageCollectionTag(me, 'rename', 'space', 'Planets', null);
    expect(await tags()).toEqual([['Cats', 'Planets'], ['Planets'], []]);
    const colors = await prisma.userTagColor.findMany({
      where: { userId: me },
      orderBy: { name: 'asc' },
      select: { label: true, color: true },
    });
    expect(colors).toEqual([
      { label: 'Cats', color: '#00ff00' },
      { label: 'Planets', color: '#ff0000' },
    ]);
  });

  it('deletes a tag from my cards and leaves everyone else’s', async () => {
    await tagged(copies[0]!, ['Space', 'Cats']);
    await manageCollectionTag(me, 'delete', 'space', null, null);
    expect(await tags()).toEqual([['Cats'], [], []]);
    const other = await prisma.userCard.findUniqueOrThrow({ where: { id: theirs } });
    expect(other.tags).toEqual(['Space']);
  });
});
