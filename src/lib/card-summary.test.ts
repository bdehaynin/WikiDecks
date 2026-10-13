import { describe, expect, it } from 'vitest';
import { cardSummary } from './card-summary';

describe('cardSummary', () => {
  it('prefers the concise description and removes markup, rules and citation markers', () => {
    expect(cardSummary('<p>Computing pioneer.[2]</p>\n---\n', 'A long article.')).toBe(
      'Computing pioneer.',
    );
  });
  it('falls back to a bounded first sentence when only an article lead is available', () => {
    const first = 'Ada Lovelace was an English mathematician and writer.';
    expect(cardSummary('', `${first} ${'Article content '.repeat(80)}`)).toBe(first);
    expect(cardSummary('topic '.repeat(100)).length).toBeLessThanOrEqual(200);
  });
});
