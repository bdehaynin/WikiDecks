/**
 * lib/server/crafting.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for trade-up validation and the tier ladder.
 *
 * The transaction body needs a live database, so what this pins is the
 * shippable contract around it: input shape validation, the successor map
 * (Legendary ceiling included), and the inheritance helper it delegates to
 * (covered in `lib/cards/variants.test.ts`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  nextCraftTier,
  tradeUp,
  TRADE_UP_INPUT_COUNT,
  TRADE_UP_SUCCESSORS,
  validateBulkTradeUpInput,
  validateTradeUpInput,
} from './crafting';
import { TRADE_UP_PANEL } from '@/components/trade-up-panel';

vi.mock('@/lib/prisma', () => {
  const tx = {
    userCard: { findMany: vi.fn(), deleteMany: vi.fn() },
    auction: { findFirst: vi.fn() },
    tradeCard: { findFirst: vi.fn() },
  };
  return { prisma: { ...tx, $transaction: (callback: (tx: unknown) => unknown) => callback(tx) } };
});

import { prisma } from '@/lib/prisma';

const mockedCopies = vi.mocked(prisma.userCard.findMany);
const mockedDelete = vi.mocked(prisma.userCard.deleteMany);
const mockedAuction = vi.mocked(prisma.auction.findFirst);
const mockedTradeCard = vi.mocked(prisma.tradeCard.findFirst);

describe('TRADE_UP_INPUT_COUNT', () => {
  it('consumes five copies per craft', () => {
    expect(TRADE_UP_INPUT_COUNT).toBe(5);
  });

  it('matches the client panel mirror (drift fails closed at the route)', () => {
    expect(TRADE_UP_PANEL.count).toBe(TRADE_UP_INPUT_COUNT);
    expect(TRADE_UP_PANEL.successors).toEqual(
      Object.fromEntries(Object.entries(TRADE_UP_SUCCESSORS).filter(([, next]) => next !== null)),
    );
  });
});

describe('validateBulkTradeUpInput', () => {
  const ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

  it('accepts multiples of five distinct ids', () => {
    expect(validateBulkTradeUpInput(['a', 'b', 'c', 'd', 'e'])).toEqual({
      ok: true,
      ids: ['a', 'b', 'c', 'd', 'e'],
    });
    expect(validateBulkTradeUpInput(ten)).toEqual({ ok: true, ids: ten });
  });

  it('rejects missing, empty and non-multiple recipes', () => {
    expect(validateBulkTradeUpInput(undefined)).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateBulkTradeUpInput([])).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateBulkTradeUpInput(['a', 'b', 'c'])).toEqual({
      ok: false,
      reason: 'NOT_MULTIPLE',
    });
    expect(validateBulkTradeUpInput(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual({
      ok: false,
      reason: 'NOT_MULTIPLE',
    });
  });

  it('rejects reused copies', () => {
    expect(validateBulkTradeUpInput(['a', 'b', 'c', 'd', 'a'])).toEqual({
      ok: false,
      reason: 'DUPLICATE_IDS',
    });
  });
});

describe('nextCraftTier', () => {
  it('climbs one rung per tier', () => {
    expect(nextCraftTier('COMMON')).toBe('PC');
    expect(nextCraftTier('PC')).toBe('RARE');
    expect(nextCraftTier('RARE')).toBe('SUPER_RARE');
    expect(nextCraftTier('SUPER_RARE')).toBe('ULTRA_RARE');
    expect(nextCraftTier('ULTRA_RARE')).toBe('LEGENDARY');
  });

  it('stops at the ceiling', () => {
    expect(nextCraftTier('LEGENDARY')).toBeNull();
  });
});

describe('tradeUp ceiling guard', () => {
  function legendaryCopy(id: string) {
    return {
      id,
      userId: 'u-1',
      inAuction: false,
      card: { rarity: 'LEGENDARY', categories: ['Science'] },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockedCopies.mockResolvedValue(['a', 'b', 'c', 'd', 'e'].map(legendaryCopy) as never);
    mockedAuction.mockResolvedValue(null);
    mockedTradeCard.mockResolvedValue(null);
  });

  it('refuses Legendary inputs before deleting anything', async () => {
    const result = await tradeUp('u-1', ['a', 'b', 'c', 'd', 'e']);
    expect(result).toEqual({ kind: 'no_higher_tier' });
    expect(mockedDelete).not.toHaveBeenCalled();
  });
});

describe('validateTradeUpInput', () => {
  const five = ['a', 'b', 'c', 'd', 'e'];

  it('accepts exactly five distinct ids', () => {
    expect(validateTradeUpInput(five)).toEqual({ ok: true, ids: five });
  });

  it('rejects missing and malformed bodies', () => {
    expect(validateTradeUpInput(undefined)).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateTradeUpInput('nope')).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
    expect(validateTradeUpInput([])).toEqual({ ok: false, reason: 'IDS_REQUIRED' });
  });

  it('rejects any count but five', () => {
    expect(validateTradeUpInput(['a'])).toEqual({ ok: false, reason: 'WRONG_COUNT' });
    expect(validateTradeUpInput([...five, 'f'])).toEqual({ ok: false, reason: 'WRONG_COUNT' });
  });

  it('rejects reused copies and blank ids', () => {
    expect(validateTradeUpInput(['a', 'b', 'c', 'd', 'a'])).toEqual({
      ok: false,
      reason: 'DUPLICATE_IDS',
    });
    expect(validateTradeUpInput(['a', 'b', 'c', 'd', '  '])).toEqual({
      ok: false,
      reason: 'WRONG_COUNT',
    });
  });
});
