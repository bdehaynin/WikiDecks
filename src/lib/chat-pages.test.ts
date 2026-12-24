import { describe, expect, it } from 'vitest';

import { mergeChat, pageLeavesGap } from './chat-pages';

const messages = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    id: `m${from + i}`,
    createdAt: new Date(1_000_000 + (from + i) * 1000).toISOString(),
  }));

describe('chat pages', () => {
  it('merges a poll that overlaps, oldest first', () => {
    expect(mergeChat(messages(1, 3), messages(2, 5)).map((m) => m.id)).toEqual([
      'm1',
      'm2',
      'm3',
      'm4',
      'm5',
    ]);
  });

  it('sees that more than a page arrived while the player was away', () => {
    expect(pageLeavesGap(messages(1, 5), messages(8, 12), 5)).toBe(true);
    expect(pageLeavesGap(messages(1, 5), messages(5, 9), 5)).toBe(false);
  });

  it('takes a full first page as the start, and sees no gap on a short one', () => {
    expect(pageLeavesGap([], messages(1, 5), 5)).toBe(true);
    expect(pageLeavesGap(messages(1, 2), messages(3, 4), 5)).toBe(false);
  });
});
