import { describe, expect, it } from 'vitest';
import { linkDirection, sortLinkedCards, titleVariants } from './linked-cards';

describe('linked cards', () => {
  it('matches stored titles with spaces or underscores', () => {
    expect(titleVariants(['Mount Everest', 'K2'])).toEqual([
      'Mount Everest',
      'Mount_Everest',
      'K2',
    ]);
  });

  it('says which way two articles link', () => {
    const out = new Set(['Nepal', 'Tibet']);
    const into = new Set(['Nepal', 'Edmund Hillary']);
    expect(linkDirection('Nepal', out, into)).toBe('both');
    expect(linkDirection('Tibet', out, into)).toBe('out');
    expect(linkDirection('Edmund_Hillary', out, into)).toBe('in');
    expect(linkDirection('Paris', out, into)).toBeNull();
  });

  it('lists owned cards first, then two-way links, then rarer cards', () => {
    const card = (
      id: string,
      owned: boolean,
      direction: 'both' | 'out',
      rarity: 'COMMON' | 'LEGENDARY',
    ) => ({
      id,
      displayTitle: id,
      owned,
      direction,
      rarity,
    });
    const sorted = sortLinkedCards([
      card('a', false, 'out', 'COMMON'),
      card('b', false, 'out', 'LEGENDARY'),
      card('c', false, 'both', 'COMMON'),
      card('d', true, 'out', 'COMMON'),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(['d', 'c', 'b', 'a']);
  });
});
