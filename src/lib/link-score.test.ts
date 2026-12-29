import { describe, expect, it } from 'vitest';
import { LINKED_MIN_SCORE, linkScore, sharedSubjects, type LinkSignals } from './link-score';

const signals = (over: Partial<LinkSignals>): LinkSignals => ({
  lead: false,
  common: false,
  fact: false,
  seeAlso: false,
  mentions: 0,
  similarRank: null,
  ...over,
});
const linked = (over: Partial<LinkSignals>, shared = 0) =>
  linkScore(signals(over), shared) >= LINKED_MIN_SCORE;

describe('linkScore', () => {
  it('a passing mention is not a link', () => {
    expect(linked({ mentions: 1 })).toBe(false);
    expect(linked({ mentions: 2 })).toBe(false);
  });

  it('several mentions, the opening, a basic fact or a "See also" are', () => {
    expect(linked({ mentions: 3 })).toBe(true);
    expect(linked({ mentions: 1, lead: true })).toBe(true);
    expect(linked({ mentions: 1, fact: true })).toBe(true);
    expect(linked({ mentions: 1, seeAlso: true })).toBe(true);
  });

  it('a common word in the opening is not', () => {
    expect(linked({ mentions: 1, lead: true, common: true })).toBe(false);
  });

  it('an alike article counts only when both share a subject', () => {
    expect(linked({ similarRank: 1 }, 0)).toBe(false);
    expect(linked({ similarRank: 4 }, 1)).toBe(true);
    expect(linked({ similarRank: 34 }, 2)).toBe(true);
  });

  it('sharing subjects alone is not enough', () => {
    expect(linked({}, 9)).toBe(false);
  });
});

describe('sharedSubjects', () => {
  it('leaves out housekeeping, births and groups of people by faith', () => {
    const a = [
      'French YouTubers',
      '1989 births',
      'Living people',
      'French Catholics',
      'Use dmy dates',
    ];
    expect(sharedSubjects(a, a)).toBe(1);
    expect(sharedSubjects(['French YouTubers'], ['french youtubers'])).toBe(1);
    expect(sharedSubjects(['French YouTubers'], ['Fruit'])).toBe(0);
  });
});
