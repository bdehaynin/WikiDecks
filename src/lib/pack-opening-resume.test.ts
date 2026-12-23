// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PackOpening } from './packs';
import {
  beginPendingPackOpening,
  finishPendingPackOpening,
  PENDING_PACK_OPENING_MAX_AGE_MS,
  pendingPackStageId,
  readPendingPackOpening,
  takeInterruptedPackRequest,
  trackPackRequest,
  updatePendingPackOpening,
} from './pack-opening-resume';

const opening = {
  pack: { id: 'frontier-pack' },
  seed: 'seed-1',
  cards: [{ id: 'alpha' }, { id: 'beta' }],
} as unknown as PackOpening;

afterEach(() => {
  window.localStorage.clear();
  vi.useRealTimers();
});

describe('pending pack opening persistence', () => {
  it('saves progress per player and only clears the matching opening', () => {
    beginPendingPackOpening('player-1', opening);
    updatePendingPackOpening('player-1', 'seed-1', { activeIndex: 1, revealStarted: true });

    expect(readPendingPackOpening('player-1')).toMatchObject({
      opening: { seed: 'seed-1' },
      activeIndex: 1,
      revealStarted: true,
    });
    expect(readPendingPackOpening('player-2')).toBeNull();

    finishPendingPackOpening('player-1', 'older-seed');
    expect(readPendingPackOpening('player-1')).not.toBeNull();
    finishPendingPackOpening('player-1', 'seed-1');
    expect(readPendingPackOpening('player-1')).toBeNull();
  });

  it('clamps an invalid saved index and maps each pack to its carousel entry', () => {
    window.localStorage.setItem(
      'wikidecks:pending-pack-opening:player-1',
      JSON.stringify({ opening, activeIndex: 999, revealStarted: true, savedAt: Date.now() }),
    );
    expect(readPendingPackOpening('player-1')?.activeIndex).toBe(1);
    expect(pendingPackStageId(opening)).toBe('pack:frontier-pack');
    expect(
      pendingPackStageId({
        ...opening,
        pack: { id: 'themed:ancient-egypt' } as PackOpening['pack'],
      }),
    ).toBe('theme:ancient-egypt');
  });

  it('drops an opening older than the resume window, even after progress updates', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    beginPendingPackOpening('player-1', opening);

    vi.setSystemTime(new Date('2026-12-20T20:00:00Z'));
    updatePendingPackOpening('player-1', 'seed-1', { activeIndex: 1, revealStarted: true });
    expect(readPendingPackOpening('player-1')?.activeIndex).toBe(1);

    vi.setSystemTime(
      new Date(Date.parse('2026-12-20T10:00:00Z') + PENDING_PACK_OPENING_MAX_AGE_MS + 1),
    );
    expect(readPendingPackOpening('player-1')).toBeNull();
    expect(window.localStorage.getItem('wikidecks:pending-pack-opening:player-1')).toBeNull();
  });

  it('treats an opening saved without a timestamp as stale', () => {
    window.localStorage.setItem(
      'wikidecks:pending-pack-opening:player-1',
      JSON.stringify({ opening, activeIndex: 0, revealStarted: false }),
    );
    expect(readPendingPackOpening('player-1')).toBeNull();
    expect(window.localStorage.getItem('wikidecks:pending-pack-opening:player-1')).toBeNull();
  });
});

describe('interrupted pack requests', () => {
  it('leaves a mark only while the answer is on its way, and reads it once', async () => {
    let answer: (value: string) => void = () => undefined;
    void trackPackRequest(() => new Promise<string>((resolve) => (answer = resolve)));
    expect(takeInterruptedPackRequest()).toBeGreaterThan(0);
    expect(takeInterruptedPackRequest()).toBeNull();
    answer('done');

    expect(await trackPackRequest(async () => 'cards')).toBe('cards');
    expect(takeInterruptedPackRequest()).toBeNull();
    await expect(trackPackRequest(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(takeInterruptedPackRequest()).toBeNull();
  });
});
