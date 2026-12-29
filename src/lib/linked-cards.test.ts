import { describe, expect, it } from 'vitest';
import { ownedFirst, titleVariants } from './linked-cards';

describe('linked cards', () => {
  it('matches stored titles with spaces or underscores', () => {
    expect(titleVariants(['Mount Everest', 'K2'])).toEqual([
      'Mount Everest',
      'Mount_Everest',
      'K2',
    ]);
  });

  it('lists owned cards first and otherwise keeps the closest first', () => {
    const card = (id: string, owned: boolean) => ({ id, owned });
    const sorted = ownedFirst([
      card('a', false),
      card('b', true),
      card('c', false),
      card('d', true),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(['b', 'd', 'a', 'c']);
  });
});
