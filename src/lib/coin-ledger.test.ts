import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { COIN_REASONS, coinReason, coinReasonLabel } from './coin-ledger';

describe('coin reasons', () => {
  it('files the reason with what it was for', () => {
    expect(coinReason('trade', 't1')).toBe('trade:t1');
    expect(coinReason('recycle')).toBe('recycle');
  });

  it('names a movement nobody labelled', () => {
    expect(coinReasonLabel('auction_sale')).toBe('Auction sale');
    expect(coinReasonLabel('unlabelled')).toBe('No reason given');
    expect(coinReasonLabel('toString')).toBe('No reason given');
  });

  it('keeps the separator out of the reasons', () => {
    expect(Object.keys(COIN_REASONS).filter((reason) => reason.includes(':'))).toEqual([]);
  });

  it('is given everywhere the code moves coins', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
      (file) => /\.tsx?$/.test(file) && !file.includes('.test.') && !file.includes('generated'),
    );
    const unnamed = files.flatMap((file) =>
      [...readFileSync(join('src', file), 'utf8').matchAll(/\bcoins: \{ (?:in|de)crement:[^}]*\}/g)]
        .filter((move) => !/^,\s*coinReason:/.test(move.input.slice(move.index + move[0].length)))
        .map((move) => `${file}: ${move[0]}`),
    );
    expect(unnamed).toEqual([]);
  });
});
