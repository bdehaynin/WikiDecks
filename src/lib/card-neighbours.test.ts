import { describe, expect, it, vi } from 'vitest';

import { cardNeighbours } from './card-neighbours';

const list = ['a', 'b', 'c'];
const beside = (shown: string, open = vi.fn()) =>
  cardNeighbours(list, (item) => item === shown, open);

describe('cardNeighbours', () => {
  it('opens the card on each side', () => {
    const open = vi.fn();
    const arrows = beside('b', open);
    arrows?.previous?.();
    arrows?.next?.();
    expect(open.mock.calls).toEqual([['a'], ['c']]);
  });

  it('stops at both ends of the list', () => {
    expect(beside('a')?.previous).toBeUndefined();
    expect(beside('a')?.next).toBeDefined();
    expect(beside('c')?.next).toBeUndefined();
  });

  it('has no arrows for a card outside the list, or alone in it', () => {
    expect(beside('z')).toBeUndefined();
    expect(cardNeighbours(['a'], () => true, vi.fn())).toBeUndefined();
  });
});
