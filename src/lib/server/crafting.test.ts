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

import { describe, expect, it } from 'vitest';

import {
  nextCraftTier,
  TRADE_UP_INPUT_COUNT,
  TRADE_UP_SUCCESSORS,
  validateBulkTradeUpInput,
  validateTradeUpInput,
} from './crafting';
import { TRADE_UP_PANEL } from '@/components/trade-up-panel';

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
    expect(nextCraftTier('LEGENDARY_PLUS')).toBeNull();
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
