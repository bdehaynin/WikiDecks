import { describe, expect, it } from 'vitest';

import { transferSignals, type TransferHistory } from './transfer-signals';

const quiet: TransferHistory = { gifts: [], sales: [], battles: [], moves: [] };
const gift = (giverId: string, receiverId: string, value: number, newGiver = false) => ({
  giverId,
  receiverId,
  value,
  newGiver,
});

describe('transferSignals', () => {
  it('says nothing about friends who give both ways', () => {
    expect(
      transferSignals({ ...quiet, gifts: [gift('a', 'b', 900), gift('b', 'a', 800)] }),
    ).toEqual([]);
  });

  it('flags gifts that all go one way', () => {
    expect(
      transferSignals({ ...quiet, gifts: [gift('b', 'a', 900), gift('b', 'a', 700)] }),
    ).toEqual([{ playerIds: ['a', 'b'], reasons: ['Gifts worth 1,600 WikiCoins, all one way'] }]);
  });

  it('flags one player filled by many new accounts, even with small gifts', () => {
    const givers = ['a', 'b', 'c', 'd'].map((id) => gift(id, 'main', 100, true));
    expect(transferSignals({ ...quiet, gifts: givers })).toEqual([
      { playerIds: ['main'], reasons: ['Gifts from 4 new accounts'] },
    ]);
    expect(transferSignals({ ...quiet, gifts: givers.slice(1) })).toEqual([]);
  });

  it('puts every reason about one pair together, in either direction', () => {
    const sale = (sellerId: string, buyerId: string, price: number) => ({
      sellerId,
      buyerId,
      rarity: 'COMMON' as const,
      price,
    });
    expect(
      transferSignals({
        ...quiet,
        sales: [sale('a', 'b', 20), sale('b', 'a', 20), sale('a', 'b', 5_000)],
        battles: [
          { a: 'a', b: 'b', count: 8 },
          { a: 'b', b: 'a', count: 7 },
        ],
      }),
    ).toEqual([
      {
        playerIds: ['a', 'b'],
        reasons: [
          '3 auctions sold to each other',
          'A card sold for 5,000 WikiCoins, far above its usual price',
          '15 paid battles against each other',
        ],
      },
    ]);
  });

  it('flags cards that go round and come back to their first owner', () => {
    const loop = (copyId: string) => [
      { copyId, from: 'a', to: 'b' },
      { copyId, from: 'b', to: 'c' },
      { copyId, from: 'c', to: 'a' },
    ];
    expect(transferSignals({ ...quiet, moves: loop('one') })).toEqual([]);
    expect(
      transferSignals({ ...quiet, moves: [...loop('one'), ...loop('two'), ...loop('three')] }),
    ).toEqual([
      {
        playerIds: ['a', 'c'],
        reasons: ['3 cards came back to a player who had given them away'],
      },
    ]);
  });
});
