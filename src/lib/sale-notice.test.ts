import { describe, expect, it } from 'vitest';

import { soldNoticeParts } from './sale-notice';

describe('soldNoticeParts', () => {
  it('names the buyer and quotes the card', () => {
    expect(soldNoticeParts({ buyerName: 'MC_Smooth', cardTitle: 'Mount Fuji' })).toEqual({
      buyer: 'MC_Smooth',
      card: '\u201cMount Fuji\u201d',
    });
  });

  it('falls back to neutral words when a name is missing', () => {
    expect(soldNoticeParts({ buyerName: null, cardTitle: null })).toEqual({
      buyer: 'A player',
      card: 'your card',
    });
    expect(soldNoticeParts({ buyerName: '   ', cardTitle: '' })).toEqual({
      buyer: 'A player',
      card: 'your card',
    });
  });

  it('keeps everything on one line and shortens long titles', () => {
    const { buyer, card } = soldNoticeParts({
      buyerName: 'Ada\r\nBcc: x@y.z',
      cardTitle: 'A'.repeat(200),
    });
    expect(buyer).not.toMatch(/[\r\n]/);
    expect(card.length).toBeLessThanOrEqual(82);
    expect(card.endsWith('\u2026\u201d')).toBe(true);
  });
});
