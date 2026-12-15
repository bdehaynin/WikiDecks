import { describe, expect, it } from 'vitest';

import {
  RATING_FLOOR,
  battleScores,
  expectedScore,
  isSeasonKey,
  previousSeason,
  ratingDelta,
  ratingNote,
  seasonBounds,
  seasonKey,
  seasonLabel,
  seasonStartRating,
} from './battle-rating';

describe('seasons', () => {
  it('are UTC calendar months', () => {
    expect(seasonKey(new Date('2026-12-31T23:59:59Z'))).toBe('2026-12');
    expect(seasonKey(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01');
    expect(seasonBounds('2026-12')).toEqual({
      start: new Date('2026-12-01T00:00:00Z'),
      end: new Date('2027-01-01T00:00:00Z'),
    });
    expect(previousSeason('2027-01')).toBe('2026-12');
    expect(seasonLabel('2026-12')).toBe('December 2026');
  });

  it('rejects malformed keys', () => {
    expect(isSeasonKey('2026-13')).toBe(false);
    expect(isSeasonKey('2026-1')).toBe(false);
    expect(isSeasonKey('2026-01')).toBe(true);
    expect(() => seasonBounds('nope')).toThrow();
  });

  it('pull last season halfway back to 1000', () => {
    expect(seasonStartRating(null)).toBe(1000);
    expect(seasonStartRating(1400)).toBe(1200);
    expect(seasonStartRating(800)).toBe(900);
  });
});

describe('ratings', () => {
  it('moves evenly matched players by half the K factor', () => {
    const fresh = { rating: 1000, games: 0 };
    expect(expectedScore(1000, 1000)).toBe(0.5);
    expect(ratingDelta(fresh, fresh, 1)).toBe(20);
    expect(ratingDelta(fresh, fresh, 0)).toBe(-20);
    expect(ratingDelta(fresh, fresh, 0.5)).toBe(0);
  });

  it('settles after the provisional games', () => {
    const settled = { rating: 1000, games: 10 };
    expect(ratingDelta(settled, settled, 1)).toBe(12);
  });

  it('rewards upsets more than expected wins', () => {
    const strong = { rating: 1400, games: 20 };
    const weak = { rating: 1000, games: 20 };
    expect(ratingDelta(weak, strong, 1)).toBe(22);
    expect(ratingDelta(strong, weak, 1)).toBe(2);
  });

  it('never drops below the floor', () => {
    const low = { rating: RATING_FLOOR + 5, games: 0 };
    expect(ratingDelta(low, { rating: 100, games: 0 }, 0)).toBe(-5);
  });
});

describe('battleScores', () => {
  const ids = ['a', 'b'] as const;

  it('does not rate a battle without an attack', () => {
    expect(battleScores({ winnerId: 'a', history: [] }, ids)).toBeNull();
  });

  it('scores wins, losses and draws', () => {
    expect(battleScores({ winnerId: 'b', history: [{}] }, ids)).toEqual([0, 1]);
    expect(battleScores({ winnerId: null, history: [{}] }, ids)).toEqual([0.5, 0.5]);
  });
});

describe('ratingNote', () => {
  it('describes the viewer’s change', () => {
    const result = {
      season: '2026-12',
      rated: true as const,
      changes: [
        { userId: 'a', before: 1000, after: 1020 },
        { userId: 'b', before: 1000, after: 980 },
      ],
    };
    expect(ratingNote(result, 'a')).toBe('Ladder rating 1,020 (+20)');
    expect(ratingNote(result, 'b')).toBe('Ladder rating 980 (−20)');
    expect(ratingNote(null, 'a')).toBeNull();
  });

  it('explains a repeat-opponent battle', () => {
    expect(ratingNote({ season: '2026-12', rated: false, reason: 'repeat_opponent' }, 'a')).toMatch(
      /already played 3 ranked battles against this player in December 2026/,
    );
  });
});
