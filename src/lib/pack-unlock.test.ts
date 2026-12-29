import { describe, expect, it } from 'vitest';

import { nextPackShelf, packsUntilUnlock, packUnlockHint, PACKS_TO_UNLOCK } from './pack-unlock';

const player = (packsOpened: number, pro: Partial<Parameters<typeof packsUntilUnlock>[0]> = {}) =>
  packsUntilUnlock({
    packsOpened,
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
    ...pro,
  });

describe('packsUntilUnlock', () => {
  it('counts down to the threshold and stays at 0 after it', () => {
    expect([0, 1, 2, 3, 50].map((opened) => player(opened))).toEqual([3, 2, 1, 0, 0]);
    expect(PACKS_TO_UNLOCK).toBe(3);
  });

  it('shows everything to PRO members, also after their PRO has ended', () => {
    expect(player(0, { subscriptionTier: 'PRO' })).toBe(0);
    expect(player(1, { subscriptionExpiresAt: new Date('2026-01-01') })).toBe(0);
  });
});

describe('nextPackShelf', () => {
  const checking = { kind: 'checking' } as const;
  const locked = { kind: 'locked', left: 1 } as const;

  it('goes from the first answer straight to the right packs', () => {
    expect(nextPackShelf(checking, 2, false)).toEqual({ kind: 'locked', left: 2 });
    expect(nextPackShelf(checking, 0, false)).toEqual({ kind: 'open' });
  });

  it('celebrates only when this player was shown the locked shelf', () => {
    expect(nextPackShelf(locked, 0, false)).toEqual({ kind: 'unlocked' });
    expect(nextPackShelf(checking, 0, true)).toEqual({ kind: 'unlocked' });
  });

  it('shows all packs when the first read fails, and never takes them away again', () => {
    const open = nextPackShelf(checking, null, false);
    expect(open).toEqual({ kind: 'open' });
    expect(nextPackShelf(open, 2, true)).toBe(open);
    expect(nextPackShelf({ kind: 'unlocked' }, 1, true)).toEqual({ kind: 'unlocked' });
  });

  it('keeps what it knows when a later read fails', () => {
    expect(nextPackShelf(locked, null, true)).toBe(locked);
  });
});

it('writes the line under the pack in the singular too', () => {
  expect(packUnlockHint(2)).toBe('Open 2 more packs to discover themed packs');
  expect(packUnlockHint(1)).toBe('Open 1 more pack to discover themed packs');
});
