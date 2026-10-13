import { describe, expect, it } from 'vitest';
import { cardSummary } from './card-summary';

describe('cardSummary', () => {
  it('prefers the concise description and removes markup, rules and citation markers', () => {
    expect(cardSummary('<p>Computing pioneer.[2]</p>\n---\n', 'A long article.')).toBe(
      'Computing pioneer.',
    );
  });
  it('normalizes highlighted Wikipedia search snippets and encoded punctuation', () => {
    expect(
      cardSummary(
        '<span class="searchmatch">AT&amp;T</span> was founded in 1983&#46; [1] It later grew.',
      ),
    ).toBe('AT&T was founded in 1983.');
    expect(cardSummary('The title is &quot;Fish &amp; Chips&quot; &#8212; a short topic.')).toBe(
      'The title is "Fish & Chips" — a short topic.',
    );
  });
  it('falls back to a bounded first sentence when only an article lead is available', () => {
    const first = 'Ada Lovelace was an English mathematician and writer.';
    expect(cardSummary('', `${first} ${'Article content '.repeat(80)}`)).toBe(first);
    expect(cardSummary('topic '.repeat(100)).length).toBeLessThanOrEqual(200);
  });
});
