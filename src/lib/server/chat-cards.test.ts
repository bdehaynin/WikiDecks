import { beforeEach, describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { card: { findMany } } }));

import { withChatCards } from './chat-cards';

const A = 'cmaaaaaaaaaaaaaaaaaaaaaaa';
const B = 'cmbbbbbbbbbbbbbbbbbbbbbbb';
const say = (content: string) => ({ id: content, content });
const row = (id: string) => ({
  id,
  wikiTitle: 'Cat',
  displayTitle: 'Cat',
  rarity: 'RARE',
  imageUrl: 'https://upload.wikimedia.org/cat.jpg',
  customImageUrl: null,
  isSensitive: false,
});

beforeEach(() => findMany.mockReset());

describe('withChatCards', () => {
  it('reads no card for a page of plain messages', async () => {
    expect(await withChatCards([say('Hi')], 'h')).toEqual([say('Hi')]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads every card of the page once, and leaves a deleted one as its link', async () => {
    findMany.mockResolvedValue([row(A)]);
    const page = [say(`https://h/card/${A}`), say(`again https://h/card/${A}`)];
    const gone = say(`https://h/card/${B}`);
    const shown = await withChatCards([...page, gone], 'h');
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]![0].where).toEqual({ id: { in: [A, B] } });
    expect(shown.map((message) => message.card?.displayTitle)).toEqual(['Cat', 'Cat', undefined]);
    expect(shown[2]).toEqual(gone);
  });

  it('shows the card of a Wikipedia article a message links to', async () => {
    findMany.mockResolvedValue([row(A)]);
    const wiki = 'https://en.wikipedia.org/wiki/';
    const shown = await withChatCards([say(`look ${wiki}Cat.`), say(`${wiki}Dog`)], 'h');
    expect(findMany.mock.calls[0]![0].where.OR[1]).toEqual({
      wikiTitle: { in: ['Cat.', 'Cat', 'Dog'] },
    });
    expect(shown.map((message) => message.card?.id)).toEqual([A, undefined]);
  });
});
