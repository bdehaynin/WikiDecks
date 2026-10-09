/**
 * lib/avatar.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for card-photo validation: focal range limits, body parsing
 * (set vs remove, card-id ownership shape, focal rejection) and the
 * `object-position` frame plus avatar resolution.
 */

import { describe, expect, it } from 'vitest';

import {
  AVATAR_FOCAL_DEFAULT,
  avatarObjectPosition,
  clampAvatarFocal,
  evaluateAvatarOwnership,
  isAvatarFocal,
  parseAvatarInput,
  resolveAvatarCard,
  toAvatarCardView,
} from './avatar';

describe('clampAvatarFocal', () => {
  it('keeps integers inside 0–100', () => {
    expect(clampAvatarFocal(0)).toBe(0);
    expect(clampAvatarFocal(32)).toBe(32);
    expect(clampAvatarFocal(100)).toBe(100);
  });

  it('clamps out-of-range input to the frame', () => {
    expect(clampAvatarFocal(-5)).toBe(0);
    expect(clampAvatarFocal(140)).toBe(100);
    expect(clampAvatarFocal(32.6)).toBe(33);
  });

  it('centres non-numeric input instead of throwing', () => {
    expect(clampAvatarFocal(NaN)).toBe(AVATAR_FOCAL_DEFAULT);
    expect(clampAvatarFocal(undefined)).toBe(AVATAR_FOCAL_DEFAULT);
    expect(clampAvatarFocal('left')).toBe(AVATAR_FOCAL_DEFAULT);
  });
});

describe('isAvatarFocal', () => {
  it('accepts integers 0–100 only', () => {
    expect(isAvatarFocal(0)).toBe(true);
    expect(isAvatarFocal(50)).toBe(true);
    expect(isAvatarFocal(100)).toBe(true);
    expect(isAvatarFocal(-1)).toBe(false);
    expect(isAvatarFocal(101)).toBe(false);
    expect(isAvatarFocal(32.5)).toBe(false);
    expect(isAvatarFocal('32')).toBe(false);
    expect(isAvatarFocal(null)).toBe(false);
  });
});

describe('avatarObjectPosition', () => {
  it('renders the CSS frame for the circular viewport', () => {
    expect(avatarObjectPosition(32, 50)).toBe('32% 50%');
    expect(avatarObjectPosition(0, 100)).toBe('0% 100%');
  });

  it('clamps hostile values rather than emitting invalid CSS', () => {
    expect(avatarObjectPosition(-20, 999)).toBe('0% 100%');
  });
});

describe('parseAvatarInput', () => {
  it('parses a set body with an optional centred frame', () => {
    expect(parseAvatarInput({ cardId: 'card-1' })).toEqual({
      ok: true,
      input: { kind: 'set', cardId: 'card-1', focalX: 50, focalY: 50 },
    });
    expect(parseAvatarInput({ cardId: 'card-1', focalX: 32, focalY: 70 })).toEqual({
      ok: true,
      input: { kind: 'set', cardId: 'card-1', focalX: 32, focalY: 70 },
    });
  });

  it('parses removal and ignores any frame', () => {
    expect(parseAvatarInput({ removeAvatar: true })).toEqual({
      ok: true,
      input: { kind: 'remove' },
    });
    expect(parseAvatarInput({ removeAvatar: true, cardId: 'card-1', focalX: 999 })).toEqual({
      ok: true,
      input: { kind: 'remove' },
    });
  });

  it('rejects missing card ids', () => {
    expect(parseAvatarInput({})).toEqual({ ok: false, reason: 'BAD_CARD_ID' });
    expect(parseAvatarInput({ cardId: '   ' })).toEqual({ ok: false, reason: 'BAD_CARD_ID' });
    expect(parseAvatarInput(null)).toEqual({ ok: false, reason: 'EMPTY_BODY' });
  });

  it('rejects out-of-range focal coordinates instead of clamping', () => {
    expect(parseAvatarInput({ cardId: 'c', focalX: -1, focalY: 50 })).toEqual({
      ok: false,
      reason: 'BAD_FOCAL_X',
    });
    expect(parseAvatarInput({ cardId: 'c', focalX: 50, focalY: 101 })).toEqual({
      ok: false,
      reason: 'BAD_FOCAL_Y',
    });
    expect(parseAvatarInput({ cardId: 'c', focalX: 12.5, focalY: 50 })).toEqual({
      ok: false,
      reason: 'BAD_FOCAL_X',
    });
  });
});

describe('resolveAvatarCard', () => {
  const card = { id: 'card-1', displayTitle: 'Ada Lovelace', imageUrl: 'https://img' };

  it('resolves the photo with its saved frame', () => {
    expect(
      resolveAvatarCard({
        avatarCardId: 'card-1',
        avatarFocalX: 32,
        avatarFocalY: 70,
        avatarCard: card,
      }),
    ).toEqual({
      cardId: 'card-1',
      displayTitle: 'Ada Lovelace',
      imageUrl: 'https://img',
      focalX: 32,
      focalY: 70,
    });
  });

  it('falls back to null without a card photo', () => {
    expect(
      resolveAvatarCard({
        avatarCardId: null,
        avatarFocalX: 50,
        avatarFocalY: 50,
        avatarCard: card,
      }),
    ).toBeNull();
    expect(
      resolveAvatarCard({
        avatarCardId: 'card-1',
        avatarFocalX: 50,
        avatarFocalY: 50,
        avatarCard: null,
      }),
    ).toBeNull();
  });

  it('clamps legacy frames rather than failing the render', () => {
    expect(
      resolveAvatarCard({
        avatarCardId: 'card-1',
        avatarFocalX: -4,
        avatarFocalY: 500,
        avatarCard: card,
      }),
    ).toEqual({
      cardId: 'card-1',
      displayTitle: 'Ada Lovelace',
      imageUrl: 'https://img',
      focalX: 0,
      focalY: 100,
    });
  });
});

describe('toAvatarCardView', () => {
  const row = {
    id: 'card-1',
    wikiTitle: 'Ada Lovelace',
    displayTitle: 'Ada Lovelace',
    customImageUrl: null,
    imageUrl: 'https://example.com/ada.jpg',
  };

  it('resolves artwork through the standard precedence with the saved frame', () => {
    expect(
      toAvatarCardView({
        avatarCardId: 'card-1',
        avatarFocalX: 32,
        avatarFocalY: 70,
        avatarCard: row,
      }),
    ).toEqual({
      cardId: 'card-1',
      displayTitle: 'Ada Lovelace',
      imageUrl: 'https://example.com/ada.jpg',
      focalX: 32,
      focalY: 70,
    });
  });

  it('prefers the curated custom image over the Wikipedia thumbnail', () => {
    expect(
      toAvatarCardView({
        avatarCardId: 'card-1',
        avatarFocalX: 50,
        avatarFocalY: 50,
        avatarCard: { ...row, customImageUrl: 'https://example.com/custom.jpg' },
      })?.imageUrl,
    ).toBe('https://example.com/custom.jpg');
  });

  it('falls back to null without a photo', () => {
    expect(
      toAvatarCardView({ avatarCardId: null, avatarFocalX: 50, avatarFocalY: 50, avatarCard: row }),
    ).toBeNull();
    expect(
      toAvatarCardView({
        avatarCardId: 'card-1',
        avatarFocalX: 50,
        avatarFocalY: 50,
        avatarCard: null,
      }),
    ).toBeNull();
  });
});

describe('evaluateAvatarOwnership', () => {
  it('opens the gate for an owned article', () => {
    expect(evaluateAvatarOwnership(true, 1)).toBe('ok');
    expect(evaluateAvatarOwnership(true, 4)).toBe('ok');
  });

  it('closes unknown articles first (404 before 403)', () => {
    expect(evaluateAvatarOwnership(false, 0)).toBe('card_not_found');
    expect(evaluateAvatarOwnership(false, 3)).toBe('card_not_found');
  });

  it('refuses articles the caller owns no copy of', () => {
    expect(evaluateAvatarOwnership(true, 0)).toBe('not_owned');
    expect(evaluateAvatarOwnership(true, -2)).toBe('not_owned');
    expect(evaluateAvatarOwnership(true, NaN)).toBe('not_owned');
  });
});
