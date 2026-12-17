import { describe, expect, it } from 'vitest';
import { countNewCards, discoveryFields, discoveryFlags, withDiscoveryFlags } from './discoveries';

describe('discoveryFlags', () => {
  it('marks unowned articles new and never-pulled ones as world firsts', () => {
    const flags = discoveryFlags(['a', 'b', 'c'], new Set(['b']), new Set(['a', 'b']));
    expect(flags).toEqual([
      { newToCollection: true, worldFirst: false },
      { newToCollection: false, worldFirst: false },
      { newToCollection: true, worldFirst: true },
    ]);
  });

  it('only marks the first slot of an article that appears twice in one pack', () => {
    const flags = discoveryFlags(['a', 'a'], new Set(), new Set());
    expect(flags.map((flag) => flag.newToCollection)).toEqual([true, false]);
    expect(flags.map((flag) => flag.worldFirst)).toEqual([true, false]);
  });
});

describe('withDiscoveryFlags', () => {
  it('adds fields only to new cards and leaves the others identical', () => {
    const cards = [{ id: 'a' }, { id: 'b' }];
    const out = withDiscoveryFlags(cards, [
      { newToCollection: true, worldFirst: false },
      { newToCollection: false, worldFirst: false },
    ]);
    expect(out[0]).toEqual({ id: 'a', newToCollection: true });
    expect(out[1]).toBe(cards[1]);
    expect(countNewCards(out)).toBe(1);
  });
});

describe('discoveryFields', () => {
  it('copies the markers for rebuilt payloads', () => {
    expect(discoveryFields({ newToCollection: true, worldFirst: true })).toEqual({
      newToCollection: true,
      worldFirst: true,
    });
    expect(discoveryFields({ newToCollection: false, worldFirst: true })).toEqual({});
    expect(discoveryFields(undefined)).toEqual({});
  });
});
