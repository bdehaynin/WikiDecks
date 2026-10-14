import { describe, expect, it } from 'vitest';
import { matchesBlockedWords, parseBlockedWords } from './content-preferences';
import { nextUsernameChangeAt } from './username';

describe('account content preferences', () => {
  it('splits Unicode words, folds case and accents, and deduplicates', () => {
    expect(parseBlockedWords(['Café, café; CAFÉ', '東京 / éléphant'])).toEqual([
      'cafe',
      '東京',
      'elephant',
    ]);
  });
  it('enforces both size limits after splitting and deduplication', () => {
    expect(() => parseBlockedWords(['x'.repeat(41)])).toThrow('40');
    expect(() => parseBlockedWords(Array.from({ length: 201 }, (_, i) => `word${i}`))).toThrow(
      '200',
    );
    expect(parseBlockedWords(Array(300).fill('same'))).toEqual(['same']);
    expect(() => parseBlockedWords(['one', 2])).toThrow('list');
  });
  it('matches whole normalized words in titles, summaries and categories', () => {
    expect(matchesBlockedWords(['cafe'], 'A CAFÉ in Paris')).toBe(true);
    expect(matchesBlockedWords(['cat'], 'Education')).toBe(false);
    expect(matchesBlockedWords(['cat'], 'Domestic cat')).toBe(true);
    expect(matchesBlockedWords([], 'Anything')).toBe(false);
  });
  it('calculates exactly seven days, including the boundary', () => {
    expect(nextUsernameChangeAt('2026-10-14T16:00:00Z')!.toISOString()).toBe(
      '2026-10-21T16:00:00.000Z',
    );
    expect(nextUsernameChangeAt(null)).toBeNull();
  });
});
