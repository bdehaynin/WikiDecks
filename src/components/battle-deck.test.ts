import { describe, expect, it } from 'vitest';
import type { CollectionCard } from '@/lib/api-client';
import { deckTotals, deckUnavailableReason, strongestDeck } from '@/components/battle-deck';

const copy = (userCardId: string, id: string, power: number, extra: Partial<CollectionCard> = {}) =>
  ({
    userCardId,
    id,
    atk: power,
    def: power,
    inAuction: false,
    lockReason: null,
    rarity: 'COMMON',
    ...extra,
  }) as unknown as CollectionCard;

describe('battle deck helpers', () => {
  it('keeps cards in auction or battle out, and a second copy of a chosen article', () => {
    const deck = [copy('u1', 'c1', 1)];
    expect(deckUnavailableReason(copy('u2', 'c2', 1, { inAuction: true }), deck)).toBe(
      'In auction',
    );
    expect(deckUnavailableReason(copy('u3', 'c3', 1, { lockReason: 'Battle room' }), deck)).toBe(
      'In battle',
    );
    expect(deckUnavailableReason(copy('u4', 'c1', 1), deck)).toBe('Already in deck');
    expect(deckUnavailableReason(copy('u1', 'c1', 1), deck)).toBeNull();
    expect(deckUnavailableReason(copy('u5', 'c5', 1, { lockReason: 'Favorite' }), deck)).toBeNull();
    expect(
      deckUnavailableReason(copy('u6', 'c6', 1, { lockReason: 'Pending trade' }), deck),
    ).toBeNull();
  });

  it('suggests the three strongest free cards about different articles', () => {
    const cards = [
      copy('a', 'c1', 90),
      copy('b', 'c1', 80),
      copy('c', 'c2', 95, { inAuction: true }),
      copy('d', 'c3', 50),
      copy('e', 'c4', 40),
      copy('f', 'c5', 10),
    ];
    expect(strongestDeck(cards).map((card) => card.userCardId)).toEqual(['a', 'd', 'e']);
  });

  it('adds up starting HP and attack with the linked bonus', () => {
    const deck = [copy('a', 'c1', 100), copy('b', 'c2', 200)];
    expect(deckTotals(deck as never, new Set(['c1']))).toEqual({ hp: 300, atk: 310, linked: 1 });
  });
});
