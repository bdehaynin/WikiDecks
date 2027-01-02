/**
 * lib/server/guest-packs.test.ts
 * ---------------------------------------------------------------------------
 * The stored first pack: what is written, and what a returning visitor sees.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  find: vi.fn(),
  create: vi.fn(),
  deleteMany: vi.fn(),
  cards: vi.fn(),
  open: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    guestPack: { findUnique: mock.find, create: mock.create, deleteMany: mock.deleteMany },
  },
}));
vi.mock('@/lib/server/cards', () => ({ getCardsByIds: mock.cards }));
vi.mock('@/lib/server/pack-opener', () => ({ openStandardBooster: mock.open }));

import { isGuestPackToken } from '@/lib/guest-pack';
import { hashGuestPackToken } from './guest-pack-claim';
import { openGuestPack, readGuestPack } from './guest-packs';

const TOKEN = 'd'.repeat(43);
const NOW = new Date('2027-01-11T12:00:00Z');
const ROW = {
  id: 'pack-1',
  cardIds: ['c1', 'c2'],
  shiny: [false, true],
  createdAt: new Date('2027-01-10T12:00:00Z'),
  claimedAt: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mock.deleteMany.mockResolvedValue({ count: 0 });
  mock.cards.mockResolvedValue([
    { id: 'c1', rarity: 'COMMON' },
    { id: 'c2', rarity: 'RARE' },
  ]);
});

describe('openGuestPack', () => {
  it('stores the draw under a hash and hands the token out once', async () => {
    mock.open.mockResolvedValue({
      source: 'database',
      cards: [{ id: 'c1' }, { id: 'c2' }],
      variants: [{ isShiny: false }, { isShiny: true }],
    });
    const opened = await openGuestPack('link:rarran', NOW);
    expect(isGuestPackToken(opened?.token)).toBe(true);
    expect(mock.open).toHaveBeenCalledWith(expect.any(String), 'SUPER_RARE');
    const { data } = mock.create.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data).toEqual({
      tokenHash: hashGuestPackToken(opened!.token),
      cardIds: ['c1', 'c2'],
      shiny: [false, true],
      source: 'link:rarran',
      createdAt: NOW,
    });
  });

  it('stores nothing when no cards came out', async () => {
    mock.open.mockResolvedValue({ source: 'database', cards: [], variants: [] });
    expect(await openGuestPack(null, NOW)).toBeNull();
    expect(mock.create).not.toHaveBeenCalled();
  });
});

describe('readGuestPack', () => {
  it('shows a waiting pack in its order, with its shiny cards', async () => {
    mock.find.mockResolvedValue(ROW);
    const state = await readGuestPack(TOKEN, NOW);
    expect(state.kind).toBe('waiting');
    if (state.kind !== 'waiting') return;
    expect(state.opening.deliveredRarities).toEqual(['COMMON', 'RARE']);
    expect(state.opening.variants.map((variant) => variant.isShiny)).toEqual([false, true]);
  });

  it('tells a pack given to an account from one that never was', async () => {
    mock.find.mockResolvedValue({ ...ROW, claimedAt: NOW });
    expect(await readGuestPack(TOKEN, NOW)).toEqual({ kind: 'claimed' });
    mock.find.mockResolvedValue(null);
    expect(await readGuestPack(TOKEN, NOW)).toEqual({ kind: 'none' });
    mock.find.mockResolvedValue({ ...ROW, createdAt: new Date('2026-12-01T00:00:00Z') });
    expect(await readGuestPack(TOKEN, NOW)).toEqual({ kind: 'none' });
  });

  it('does not ask the database about a cookie it never wrote', async () => {
    expect(await readGuestPack('nonsense')).toEqual({ kind: 'none' });
    expect(mock.find).not.toHaveBeenCalled();
  });
});
