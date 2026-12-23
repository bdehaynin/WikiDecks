import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  tactical: vi.fn(),
  room: vi.fn(),
  copy: vi.fn(),
  auction: vi.fn(),
  trade: vi.fn(),
  delete: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: mocks.queryRaw,
    tacticalDuel: { findFirst: mocks.tactical },
    roomMember: { findFirst: mocks.room },
    userCard: { findUnique: mocks.copy, delete: mocks.delete },
    auction: { findFirst: mocks.auction },
    tradeCard: { findFirst: mocks.trade },
    user: { update: mocks.update },
  };
  return { prisma: { ...tx, $transaction: (run: (client: unknown) => unknown) => run(tx) } };
});

import { dustUserCard } from './dusting';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queryRaw.mockResolvedValue([]);
  mocks.tactical.mockResolvedValue({ id: 'duel' });
  mocks.room.mockResolvedValue(null);
  mocks.copy.mockResolvedValue({
    id: 'copy-1',
    userId: 'player',
    inAuction: false,
    isFavorite: false,
    user: { showcaseCards: [] },
  });
  mocks.auction.mockResolvedValue(null);
  mocks.trade.mockResolvedValue(null);
});

describe('dustUserCard battle lock', () => {
  it('does not delete or credit a favorite copy', async () => {
    mocks.copy.mockResolvedValue({
      id: 'copy-1',
      userId: 'player',
      inAuction: false,
      isFavorite: true,
      user: { showcaseCards: [] },
    });
    mocks.tactical.mockResolvedValue(null);
    mocks.update.mockResolvedValue({ coins: 101 });
    expect(await dustUserCard('player', 'copy-1')).toEqual({ kind: 'locked', reason: 'FAVORITE' });
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('keeps a copy shown in the profile showcase', async () => {
    mocks.copy.mockResolvedValue({
      id: 'copy-1',
      userId: 'player',
      inAuction: false,
      isFavorite: false,
      user: { showcaseCards: ['copy-1'] },
    });
    expect(await dustUserCard('player', 'copy-1')).toEqual({ kind: 'locked', reason: 'SHOWCASE' });
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it('does not delete or credit a copy fielded in an active battle', async () => {
    expect(await dustUserCard('player', 'copy-1')).toEqual({
      kind: 'locked',
      reason: 'IN_BATTLE',
    });
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe('dustUserCard payout', () => {
  it('credits a Legendary copy 100 coins', async () => {
    mocks.copy.mockResolvedValue({
      id: 'copy-1',
      userId: 'player',
      inAuction: false,
      isFavorite: false,
      user: { showcaseCards: [] },
      card: { rarity: 'LEGENDARY' },
    });
    mocks.tactical.mockResolvedValue(null);
    mocks.update.mockResolvedValue({ coins: 600 });
    expect(await dustUserCard('player', 'copy-1')).toEqual({
      kind: 'ok',
      userCardId: 'copy-1',
      coinsCredited: 100,
      coins: 600,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { coins: { increment: 100 } } }),
    );
  });
});
