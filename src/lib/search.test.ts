/**
 * lib/search.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for permissive card search.
 *
 * One query checks the title AND the article text. These tests pin the
 * matching rule; the collection and auction routes mirror it with Prisma
 * `contains` filters on the same two fields.
 */

import { describe, expect, it } from 'vitest';

import { cardMatchesQuery, normalizeQuery } from './search';

describe('normalizeQuery', () => {
  it('lowercases, trims and collapses', () => {
    expect(normalizeQuery('  Bishop   OF  Rome ')).toBe('bishop of rome');
  });
});

describe('cardMatchesQuery', () => {
  it('matches titles case-insensitively', () => {
    expect(cardMatchesQuery('Bishop', 'A chess piece.', 'bishop')).toBe(true);
    expect(cardMatchesQuery('Bishop', 'A chess piece.', 'BISHOP')).toBe(true);
    expect(cardMatchesQuery('Rook', 'A chess piece.', 'bishop')).toBe(false);
  });

  it('matches snippet body text', () => {
    expect(cardMatchesQuery('Rook', 'Moves like a bishop but straight.', 'bishop')).toBe(true);
  });

  it('treats an empty query as no filter', () => {
    expect(cardMatchesQuery('Rook', 'A piece.', '')).toBe(true);
    expect(cardMatchesQuery('Rook', 'A piece.', '   ')).toBe(true);
  });

  it('tolerates a missing snippet', () => {
    expect(cardMatchesQuery('Bishop', null, 'bishop')).toBe(true);
    expect(cardMatchesQuery('Rook', null, 'bishop')).toBe(false);
    expect(cardMatchesQuery('Rook', undefined, '')).toBe(true);
  });
});
