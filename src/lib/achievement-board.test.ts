import { describe, expect, it } from 'vitest';

import { boardCards, groupCards, statusOf, summarize, type BoardEntry } from './achievement-board';

function entry(code: string, overrides: Partial<BoardEntry> = {}): BoardEntry {
  return {
    code,
    name: code,
    category: 'collection',
    rewardWB: 25,
    target: 1,
    series: null,
    progress: 0,
    percent: 0,
    unlocked: false,
    claimed: false,
    ...overrides,
  };
}

const collector = (code: string, target: number, cards: number, claimed = false) =>
  entry(code, {
    series: 'collector',
    target,
    progress: cards,
    percent: Math.min(100, Math.floor((cards / target) * 100)),
    unlocked: cards >= target,
    claimed,
  });

describe('statusOf', () => {
  it('reads ready, in progress, not started and done', () => {
    expect(statusOf(entry('A', { unlocked: true }))).toBe('ready');
    expect(statusOf(entry('A', { unlocked: true, claimed: true }))).toBe('done');
    expect(statusOf(entry('A', { target: 5, progress: 2 }))).toBe('progress');
    expect(statusOf(entry('A'))).toBe('todo');
    expect(statusOf(entry('GUILD', { target: null, progress: 0 }))).toBe('todo');
  });
});

describe('boardCards', () => {
  it('shows one card per series: the lowest ready tier, with the others counted', () => {
    const cards = boardCards([
      collector('COLLECT_50', 50, 120),
      collector('COLLECT_100', 100, 120),
      collector('COLLECT_250', 250, 120),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      entry: { code: 'COLLECT_50' },
      status: 'ready',
      tier: { index: 0, count: 3, claimed: 0 },
      moreReady: 1,
    });
  });

  it('moves on to the next tier once the lower ones are claimed', () => {
    const [card] = boardCards([
      collector('COLLECT_50', 50, 120, true),
      collector('COLLECT_100', 100, 120, true),
      collector('COLLECT_250', 250, 120),
    ]);
    expect(card).toMatchObject({
      entry: { code: 'COLLECT_250' },
      status: 'progress',
      tier: { index: 2, count: 3, claimed: 2 },
    });
  });

  it('shows the top tier as done when the whole series is claimed', () => {
    const [card] = boardCards([
      collector('COLLECT_50', 50, 60, true),
      collector('COLLECT_100', 100, 160, true),
    ]);
    expect(card).toMatchObject({ entry: { code: 'COLLECT_100' }, status: 'done' });
  });
});

describe('groupCards and summarize', () => {
  it('puts ready first and the closest goal first among those in progress', () => {
    const entries = [
      entry('FAR', { target: 10, progress: 1, percent: 10 }),
      entry('READY', { unlocked: true }),
      entry('CLOSE', { target: 10, progress: 9, percent: 90 }),
      entry('NEW'),
      entry('OLD', { unlocked: true, claimed: true, rewardWB: 50 }),
    ];
    const groups = groupCards(boardCards(entries));
    expect(groups.ready.map((card) => card.entry.code)).toEqual(['READY']);
    expect(groups.progress.map((card) => card.entry.code)).toEqual(['CLOSE', 'FAR']);
    expect(groups.todo.map((card) => card.entry.code)).toEqual(['NEW']);
    expect(groups.done.map((card) => card.entry.code)).toEqual(['OLD']);
    expect(summarize(entries)).toMatchObject({
      claimed: 1,
      total: 5,
      earnedWB: 50,
      readyCount: 1,
      readyWB: 25,
      next: { code: 'CLOSE' },
    });
  });
});
