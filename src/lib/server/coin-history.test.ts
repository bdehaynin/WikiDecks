import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  coinMovement: { findMany: vi.fn() },
  auction: { findMany: vi.fn() },
  trade: { findMany: vi.fn() },
  wikiBattle: { findMany: vi.fn() },
}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import { COIN_HISTORY_PAGE, playerCoinHistory } from './coin-history';

const at = new Date('2027-01-02T03:04:05Z');
const row = (id: number, reason: string, ref: string | null = null, delta = 10) => ({
  id: BigInt(id),
  delta,
  balance: 100 + id,
  reason,
  ref,
  createdAt: at,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.auction.findMany.mockResolvedValue([]);
  db.trade.findMany.mockResolvedValue([]);
  db.wikiBattle.findMany.mockResolvedValue([]);
});

describe('a player’s WikiCoins history', () => {
  it('says what each movement was for', async () => {
    db.coinMovement.findMany.mockResolvedValue([
      row(9, 'auction_bid', 'lot1', -50),
      row(8, 'auction_sale', 'lot1'),
      row(7, 'trade', 't1'),
      row(6, 'battle', 'b1'),
      row(5, 'themed_pack', 'volcanoes', -200),
      row(4, 'theme_album', 'theme-album:volcanoes:10'),
      row(3, 'weekly_quest', 'open_boosters'),
      row(2, 'first_steps', 'win_battle'),
      row(1, 'opening'),
    ]);
    db.auction.findMany.mockResolvedValue([{ id: 'lot1', card: { displayTitle: 'Tokyo' } }]);
    db.trade.findMany.mockResolvedValue([
      { id: 't1', sender: { id: 'me', username: 'Me' }, receiver: { id: 'x', username: 'Ada' } },
    ]);
    db.wikiBattle.findMany.mockResolvedValue([
      { id: 'b1', challenger: { id: 'y', username: 'Bo' }, opponent: { id: 'me', username: 'Me' } },
    ]);
    const { lines, before } = await playerCoinHistory('me', null);
    expect(lines.map(({ label, detail }) => [label, detail])).toEqual([
      ['Auction bid', 'Tokyo'],
      ['Auction sale', 'Tokyo'],
      ['Trade', 'With Ada'],
      ['Battle reward', 'Against Bo'],
      ['Themed pack opened', 'Volcanoes'],
      ['Theme album reward', 'Volcanoes'],
      ['Weekly quest', 'Open 3 packs'],
      ['First steps', 'Win a battle'],
      ['Starting balance', null],
    ]);
    expect(lines[0]).toEqual({
      id: '9',
      label: 'Auction bid',
      detail: 'Tokyo',
      delta: -50,
      balance: 109,
      createdAt: at.toISOString(),
    });
    expect(before).toBeNull();
    // One look-up for the lot, however many movements it had.
    expect(db.auction.findMany.mock.calls[0]![0].where).toEqual({ id: { in: ['lot1'] } });
  });

  it('never looks past the player’s own rows', async () => {
    db.coinMovement.findMany.mockResolvedValue([row(2, 'trade', 't1'), row(1, 'battle', 'b1')]);
    await playerCoinHistory('me', 40n);
    expect(db.coinMovement.findMany.mock.calls[0]![0].where).toEqual({
      userId: 'me',
      id: { lt: 40n },
    });
    expect(db.trade.findMany.mock.calls[0]![0].where.OR).toEqual([
      { senderId: 'me' },
      { receiverId: 'me' },
    ]);
    expect(db.wikiBattle.findMany.mock.calls[0]![0].where.OR).toEqual([
      { challengerId: 'me' },
      { opponentId: 'me' },
    ]);
    expect(db.auction.findMany).not.toHaveBeenCalled();
  });

  it('shows a movement whose lot, goal or reason is gone', async () => {
    db.coinMovement.findMany.mockResolvedValue([
      row(4, 'auction_refund', 'gone'),
      row(3, 'achievement', 'RETIRED'),
      row(2, 'unlabelled'),
      row(1, 'weekly_quest', 'toString'),
    ]);
    const { lines } = await playerCoinHistory('me', null);
    expect(lines.map(({ label, detail }) => [label, detail])).toEqual([
      ['Auction bid returned', null],
      ['Achievement', null],
      ['Other', null],
      ['Weekly quest', null],
    ]);
  });

  it('hands out the next page only when there is one', async () => {
    const many = Array.from({ length: COIN_HISTORY_PAGE + 1 }, (_, i) => row(100 - i, 'recycle'));
    db.coinMovement.findMany.mockResolvedValue(many);
    const { lines, before } = await playerCoinHistory('me', null);
    expect(lines).toHaveLength(COIN_HISTORY_PAGE);
    expect(before).toBe(lines.at(-1)!.id);
  });
});
