/**
 * lib/server/cosmetics.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for cosmetics ownership rules: input validation, the
 * equip decision matrix (slots, ownership, PRO gates, free defaults) and
 * the server/local id translation.
 */

import { describe, expect, it } from 'vitest';

import { localMatId, localRoomId, serverMatId, serverRoomId } from '../cosmetics';
import { isFreeItem, resolveEquip, validateEquipInput, type CosmeticItemView } from './cosmetics';

function item(overrides: Partial<CosmeticItemView> = {}): CosmeticItemView {
  return {
    id: 'mat-neon-cyberpunk',
    type: 'MAT',
    slot: 'mat',
    name: 'Neon Cyberpunk',
    description: 'Test mat.',
    cssClass: 'cyberpunk',
    priceCoins: 500,
    priceCents: null,
    isProExclusive: false,
    owned: true,
    ...overrides,
  };
}

describe('validateEquipInput', () => {
  it('accepts well-formed mat and room equips', () => {
    expect(validateEquipInput({ slot: 'mat', cosmeticId: 'mat-neon-cyberpunk' })).toEqual({
      ok: true,
      slot: 'mat',
      cosmeticId: 'mat-neon-cyberpunk',
    });
    expect(validateEquipInput({ slot: 'room', cosmeticId: 'room-spotlight' }).ok).toBe(true);
  });

  it('names each invalid parameter', () => {
    expect(validateEquipInput({ slot: 'chair', cosmeticId: 'x' })).toEqual({
      ok: false,
      reason: 'SLOT_REQUIRED',
    });
    expect(validateEquipInput({ slot: 'mat', cosmeticId: '  ' })).toEqual({
      ok: false,
      reason: 'COSMETIC_REQUIRED',
    });
  });
});

describe('resolveEquip', () => {
  it('equips owned items into matching slots', () => {
    expect(resolveEquip(item(), 'mat', false)).toEqual({ ok: true });
  });

  it('rejects unknown items and wrong slots', () => {
    expect(resolveEquip(null, 'mat', false)).toEqual({ ok: false, reason: 'UNKNOWN_ITEM' });
    expect(resolveEquip(item(), 'room', false)).toEqual({ ok: false, reason: 'WRONG_SLOT' });
  });

  it('refuses unowned items', () => {
    expect(resolveEquip(item({ owned: false }), 'mat', false)).toEqual({
      ok: false,
      reason: 'NOT_OWNED',
    });
  });

  it('gates PRO exclusives on a live subscription', () => {
    const pro = item({ id: 'mat-holographic-wood', isProExclusive: true });
    expect(resolveEquip(pro, 'mat', false)).toEqual({ ok: false, reason: 'PRO_REQUIRED' });
    expect(resolveEquip(pro, 'mat', true)).toEqual({ ok: true });
  });

  it('lets free defaults through with no rows', () => {
    const free = item({
      id: 'mat-default-felt',
      priceCoins: 0,
      priceCents: null,
      owned: false,
    });
    expect(isFreeItem(free)).toBe(true);
    expect(isFreeItem(item())).toBe(false);
    expect(resolveEquip(free, 'mat', false)).toEqual({ ok: true });
  });
});

describe('id translation', () => {
  it('round-trips server and local ids', () => {
    expect(serverMatId('neon-cyberpunk')).toBe('mat-neon-cyberpunk');
    expect(serverRoomId('deep-space')).toBe('room-deep-space');
    expect(localMatId('mat-neon-cyberpunk')).toBe('neon-cyberpunk');
    expect(localRoomId('room-deep-space')).toBe('deep-space');
    expect(localMatId(null)).toBe('default-felt');
    expect(localRoomId('junk')).toBe('arena-night');
  });
});
