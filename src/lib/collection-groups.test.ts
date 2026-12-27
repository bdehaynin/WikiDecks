/**
 * lib/collection-groups.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for duplicate stacking (same-treatment copies stack with a
 * count, distinct treatments stay separate, representative prefers unlocked
 * copies) and picker copy tags (`#n` for repeats, nothing for singletons).
 */

import { describe, expect, it } from 'vitest';

import { copyTags, groupCopies, pickCopies, pileWindow } from './collection-groups';

interface TestCopy {
  userCardId: string;
  cardId: string;
  isFavorite: boolean;
  inAuction: boolean;
  variant: { isFullArt: boolean; isShiny: boolean };
}

const KEYS = {
  cardId: (copy: TestCopy) => copy.cardId,
  variant: (copy: TestCopy) => copy.variant,
  inAuction: (copy: TestCopy) => copy.inAuction,
};

function copy(
  userCardId: string,
  cardId: string,
  overrides: Partial<Pick<TestCopy, 'isFavorite' | 'inAuction' | 'variant'>> = {},
): TestCopy {
  return {
    userCardId,
    cardId,
    isFavorite: false,
    inAuction: false,
    variant: { isFullArt: false, isShiny: false },
    ...overrides,
  };
}

describe('groupCopies', () => {
  it('stacks identical copies with a count', () => {
    const groups = groupCopies([copy('a', 'c-1'), copy('b', 'c-1'), copy('c', 'c-1')], KEYS);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.copies).toHaveLength(3);
    expect(groups[0]?.representative.userCardId).toBe('a');
  });

  it('stacks retired Full Art with standard copies and keeps shiny separate', () => {
    const groups = groupCopies(
      [
        copy('a', 'c-1'),
        copy('b', 'c-1', { variant: { isFullArt: false, isShiny: true } }),
        copy('c', 'c-1', { variant: { isFullArt: true, isShiny: false } }),
        copy('d', 'c-2'),
      ],
      KEYS,
    );
    expect(groups).toHaveLength(3);
    expect(groups.map((group) => group.copies.length)).toEqual([2, 1, 1]);
  });

  it('prefers an unlocked copy as representative', () => {
    const groups = groupCopies([copy('a', 'c-1', { inAuction: true }), copy('b', 'c-1')], KEYS);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.representative.userCardId).toBe('b');
  });

  it('falls back to the first copy when all are escrowed', () => {
    const groups = groupCopies(
      [copy('a', 'c-1', { inAuction: true }), copy('b', 'c-1', { inAuction: true })],
      KEYS,
    );
    expect(groups[0]?.representative.userCardId).toBe('a');
  });

  it('keeps first-seen order across cards', () => {
    const groups = groupCopies([copy('a', 'c-2'), copy('b', 'c-1'), copy('c', 'c-2')], KEYS);
    expect(groups.map((group) => group.cardId)).toEqual(['c-2', 'c-1']);
    expect(groups[0]?.copies.map((entry) => entry.userCardId)).toEqual(['a', 'c']);
  });

  it('returns no groups for an empty collection', () => {
    expect(groupCopies([], KEYS)).toEqual([]);
  });
});

describe('copyTags', () => {
  it('tags only repeated cards, numbered in list order', () => {
    const tags = copyTags([
      { userCardId: 'a', cardId: 'c-1' },
      { userCardId: 'b', cardId: 'c-2' },
      { userCardId: 'c', cardId: 'c-1' },
      { userCardId: 'd', cardId: 'c-1' },
    ]);
    expect(tags.get('a')).toBe('#1');
    expect(tags.get('c')).toBe('#2');
    expect(tags.get('d')).toBe('#3');
    expect(tags.has('b')).toBe(false);
  });

  it('returns an empty map for singletons and empty lists', () => {
    expect(copyTags([]).size).toBe(0);
    expect(copyTags([{ userCardId: 'a', cardId: 'c-1' }]).size).toBe(0);
  });
});

describe('pickCopies', () => {
  const copy = (userCardId: string, extra = {}) => ({
    userCardId,
    isFavorite: false,
    inAuction: false,
    lockReason: null,
    tags: [],
    ...extra,
  });
  const pile = [
    copy('favorite', { isFavorite: true }),
    copy('tagged', { tags: ['Keep'] }),
    copy('plain-1'),
    copy('held', { lockReason: 'Trade' }),
    copy('plain-2'),
  ];

  it('takes plain copies first, then tagged ones, then favorites and held copies', () => {
    expect(pickCopies(pile, 2)).toEqual(['plain-1', 'plain-2']);
    expect(pickCopies(pile, 3)).toEqual(['plain-1', 'plain-2', 'tagged']);
    expect(pickCopies(pile, 5)).toHaveLength(5);
  });

  it('gives up a shiny copy after the tagged ones', () => {
    const shiny = copy('a-shiny', { variant: { isShiny: true } });
    expect(pickCopies([shiny, ...pile], 4)).toEqual(['plain-1', 'plain-2', 'tagged', 'a-shiny']);
  });

  it('picks nothing at zero and never more than the pile', () => {
    expect(pickCopies(pile, 0)).toEqual([]);
    expect(pickCopies(pile, 9)).toHaveLength(5);
  });
});

it('represents a pile by a copy that can be sold, not by the favorite', () => {
  const pile = [
    { id: 'star', free: false },
    { id: 'spare', free: true },
  ];
  const [stack] = groupCopies(pile, {
    cardId: () => 'card',
    variant: () => ({ isFullArt: false, isShiny: false }),
    inAuction: () => false,
    isFree: (copy) => copy.free,
  });
  expect(stack!.representative.id).toBe('spare');
});

describe('pileWindow', () => {
  const pile = (cardId: string, count: number, isShiny = false) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${cardId}${isShiny ? '*' : ''}${i}`,
      cardId,
      isShiny,
    }));

  it('pages by pile, never cutting one in two', () => {
    const copies = [...pile('a', 3), ...pile('a', 1, true), ...pile('b', 2), ...pile('c', 1)];
    expect(pileWindow(copies, 0, 2)).toEqual({
      ids: ['a0', 'a1', 'a2', 'a*0'],
      piles: [['a0', 'a1', 'a2'], ['a*0']],
      pileTotal: 4,
    });
    expect(pileWindow(copies, 2, 2).ids).toEqual(['b0', 'b1', 'c0']);
    expect(pileWindow(copies, 4, 2)).toEqual({ ids: [], piles: [], pileTotal: 4 });
  });

  it('keeps a pile together when its copies are spread over the list', () => {
    const [first, second] = pile('a', 2);
    expect(pileWindow([first!, ...pile('b', 1), second!], 0, 1).ids).toEqual(['a0', 'a1']);
  });

  it('shortens huge piles so a page stays light', () => {
    expect(pileWindow([...pile('a', 1500), ...pile('b', 1)], 0, 50).ids).toHaveLength(21);
  });
});
