import { describe, expect, it } from 'vitest';
import { battleLabel, feedEventKey, foldWins, parseFeedEventKey, timeAgo } from './friends-feed';

describe('friends feed helpers', () => {
  it('round-trips event keys and refuses anything else', () => {
    expect(parseFeedEventKey(feedEventKey('pull', 'abc_1'))).toEqual({ kind: 'pull', id: 'abc_1' });
    expect(parseFeedEventKey('trade:abc')).toBeNull();
    expect(parseFeedEventKey('win:../x')).toBeNull();
    expect(parseFeedEventKey(42)).toBeNull();
  });

  it('names wins and keeps group battles to the table-topper', () => {
    expect(battleLabel('wikibattle:1', 500, 15)).toBe('won a 1v1 battle');
    expect(battleLabel('wikibattle:1', 500, 15, 'you')).toBe('beat you in a battle');
    expect(battleLabel('tactical:1', 500, 15)).toBe('won a duel');
    expect(battleLabel('group:r:u', 15, 15)).toBe('won a group battle');
    expect(battleLabel('group:r:u', 5, 15)).toBeNull();
  });

  it('says how long ago in plain words', () => {
    const now = Date.UTC(2026, 11, 16, 12);
    expect(timeAgo(new Date(now - 20_000), now)).toBe('just now');
    expect(timeAgo(new Date(now - 5 * 60_000), now)).toBe('5 min ago');
    expect(timeAgo(new Date(now - 3 * 3_600_000), now)).toBe('3 h ago');
    expect(timeAgo(new Date(now - 26 * 3_600_000), now)).toBe('1 day ago');
  });
});

describe('foldWins', () => {
  const win = (userId: string, cheers = 0) => ({
    kind: 'win' as const,
    userId,
    verb: 'won a 1v1 battle',
    cheers,
    cheered: false,
  });
  it('joins wins in a row by the same player and adds up their bravos', () => {
    const pull = { ...win('a'), kind: 'pull' as const, verb: 'pulled' };
    const rows = foldWins([win('a', 1), win('a', 2), win('b'), win('a'), pull, pull]);
    expect(rows.map((row) => [row.userId, row.kind, row.times, row.cheers])).toEqual([
      ['a', 'win', 2, 3],
      ['b', 'win', 1, 0],
      ['a', 'win', 1, 0],
      ['a', 'pull', 1, 0],
      ['a', 'pull', 1, 0],
    ]);
  });
});
