import { describe, expect, it } from 'vitest';

import { finishesTear, swipeDirection, swipeProgress } from './tear-gesture';

const pack = { left: 100, width: 200 };

describe('swipeDirection', () => {
  it('is not a swipe until the pointer has clearly moved sideways', () => {
    expect(swipeDirection(100, 104)).toBeNull();
    expect(swipeDirection(100, 120)).toBe(1);
    expect(swipeDirection(100, 80)).toBe(-1);
  });
});

describe('swipeProgress', () => {
  it('goes through at the far edge, in both directions', () => {
    expect(swipeProgress(100, 100, 1, pack)).toBe(0);
    expect(swipeProgress(100, 300, 1, pack)).toBe(1);
    expect(swipeProgress(300, 100, -1, pack)).toBe(1);
  });

  it('can be completed from the middle of the pack', () => {
    expect(swipeProgress(200, 300, 1, pack)).toBe(1);
    expect(swipeProgress(200, 100, -1, pack)).toBe(1);
  });

  it('still needs a real swipe when it starts at the far edge', () => {
    expect(swipeProgress(295, 305, 1, pack)).toBeLessThan(0.15);
  });

  it('does not ask for more than the pack width when it starts beside the pack', () => {
    expect(swipeProgress(60, 260, 1, pack)).toBe(1);
  });

  it('closes again as the pointer goes back past its start', () => {
    expect(swipeProgress(150, 120, 1, pack)).toBe(0);
  });
});

describe('finishesTear', () => {
  it('finishes past the point of no return, or on a quick flick', () => {
    expect(finishesTear(0.5, 0)).toBe(true);
    expect(finishesTear(0.2, 0)).toBe(false);
    expect(finishesTear(0.2, 3)).toBe(true);
    expect(finishesTear(0.05, 9)).toBe(false);
  });
});
