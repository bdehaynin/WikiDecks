import { describe, expect, it, vi } from 'vitest';

import type { BattleState } from '@/lib/wiki-battle';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));

import { owesMove } from './wiki-battles';

function state(change: object = {}): BattleState {
  return {
    players: [
      { id: 'challenger', deck: [] },
      { id: 'opponent', deck: [] },
    ],
    pending: null,
    turnUserId: 'challenger',
    ...change,
  } as unknown as BattleState;
}

describe('owesMove', () => {
  it('asks the challenged player to answer an invitation', () => {
    expect(owesMove('pending', state(), 'opponent')).toBe(true);
    expect(owesMove('pending', state(), 'challenger')).toBe(false);
  });

  it('asks only the player without a locked deck', () => {
    const locked = state({
      players: [
        { id: 'challenger', deck: [{}] },
        { id: 'opponent', deck: [] },
      ],
    });
    expect(owesMove('deck_selection', locked, 'challenger')).toBe(false);
    expect(owesMove('deck_selection', locked, 'opponent')).toBe(true);
  });

  it('asks the attacker, then the defender, then no one once it is over', () => {
    expect(owesMove('active', state(), 'challenger')).toBe(true);
    const attacked = state({ pending: { attackerId: 'challenger' } });
    expect(owesMove('active', attacked, 'challenger')).toBe(false);
    expect(owesMove('active', attacked, 'opponent')).toBe(true);
    expect(owesMove('completed', attacked, 'opponent')).toBe(false);
  });
});
