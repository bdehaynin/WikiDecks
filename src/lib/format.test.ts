/**
 * lib/format.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for presentation helpers. The bid timestamp is hand-rolled
 * French (fixed month table) so every environment renders the identical
 * string the history table pins.
 */

import { describe, expect, it } from 'vitest';

import { formatBidTime, formatNumber } from './format';

describe('formatNumber', () => {
  it('groups thousands', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
  });
});

describe('formatBidTime', () => {
  it('renders UTC stamps as French short dates', () => {
    expect(formatBidTime('2026-10-09T21:31:00.000Z')).toBe('09 oct., 21:31');
    expect(formatBidTime(new Date('2026-01-02T03:04:00.000Z'))).toBe('02 janv., 03:04');
  });

  it('degrades garbage to an em dash', () => {
    expect(formatBidTime('not-a-date')).toBe('—');
  });
});
