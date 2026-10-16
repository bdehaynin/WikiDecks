// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import type { PackOpening } from './packs';
import {
  beginPendingPackOpening,
  finishPendingPackOpening,
  pendingPackStageId,
  readPendingPackOpening,
  updatePendingPackOpening,
} from './pack-opening-resume';

const opening = {
  pack: { id: 'frontier-pack' },
  seed: 'seed-1',
  cards: [{ id: 'alpha' }, { id: 'beta' }],
} as unknown as PackOpening;

afterEach(() => window.localStorage.clear());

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
      JSON.stringify({ opening, activeIndex: 999, revealStarted: true }),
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
});
