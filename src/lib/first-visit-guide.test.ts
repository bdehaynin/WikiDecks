import { describe, expect, it } from 'vitest';

import { firstVisitCopy, firstVisitStage, parseFirstVisitMemory } from './first-visit-guide';

const fresh = {
  newcomer: true,
  hasCard: false,
  wonBattle: false,
  pastFirstPack: false,
  memory: {},
};

describe('firstVisitStage', () => {
  it('starts only for a newcomer who has done nothing but open packs', () => {
    expect(firstVisitStage(fresh)).toBe('pack');
    expect(firstVisitStage({ ...fresh, hasCard: true })).toBe('battle');
    expect(firstVisitStage({ ...fresh, newcomer: false })).toBeNull();
    expect(firstVisitStage({ ...fresh, hasCard: true, pastFirstPack: true })).toBeNull();
  });

  it('moves on once started: pack, then battle, then market', () => {
    const memory = { started: true };
    expect(firstVisitStage({ ...fresh, memory })).toBe('pack');
    expect(firstVisitStage({ ...fresh, memory, hasCard: true })).toBe('battle');
    expect(firstVisitStage({ ...fresh, memory: { ...memory, battled: true }, hasCard: true })).toBe(
      'market',
    );
    expect(firstVisitStage({ ...fresh, memory, hasCard: true, wonBattle: true })).toBe('market');
  });

  it('keeps going after the first-steps checklist is hidden, and stops when done', () => {
    expect(firstVisitStage({ ...fresh, newcomer: false, memory: { started: true } })).toBe('pack');
    expect(firstVisitStage({ ...fresh, memory: { started: true, done: true } })).toBeNull();
  });
});

describe('firstVisitCopy', () => {
  it('highlights the control on the page where the step happens', () => {
    expect(firstVisitCopy('pack', 'pack')).toMatchObject({ target: 'open-pack', action: null });
    expect(firstVisitCopy('battle', 'battle')).toMatchObject({ target: 'quick-match' });
    expect(firstVisitCopy('battle', 'pack').action).toMatchObject({ href: '/battle' });
  });

  it('finishes on the Auction House', () => {
    expect(firstVisitCopy('market', 'auctions').action).toMatchObject({ kind: 'finish' });
    expect(firstVisitCopy('market', 'battle').action).toMatchObject({ href: '/auctions' });
  });
});

describe('parseFirstVisitMemory', () => {
  it('ignores anything that is not the stored shape', () => {
    expect(parseFirstVisitMemory(null)).toEqual({});
    expect(parseFirstVisitMemory('not json')).toEqual({});
    expect(parseFirstVisitMemory('{"started":true,"done":"yes"}')).toEqual({
      started: true,
      battled: false,
      done: false,
    });
  });
});
