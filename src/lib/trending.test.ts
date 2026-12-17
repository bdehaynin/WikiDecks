import { describe, expect, it } from 'vitest';

import { describesRecentDeath, pickTrendingArticles, trendingBonus, trendingKey } from './trending';

const now = new Date('2026-12-16T03:00:00Z');
const article = (title: string, description = '', rank = 1) => ({
  title,
  displayTitle: title,
  description,
  views: 1000,
  rank,
});

describe('trending', () => {
  it('spots recent deaths from the short description', () => {
    expect(describesRecentDeath('American actor (1950–2026)', now)).toBe(true);
    expect(describesRecentDeath('British singer (1941-2025)', now)).toBe(true);
    expect(describesRecentDeath('French painter (1840–1926)', now)).toBe(false);
    expect(describesRecentDeath('American actor (born 1950)', now)).toBe(false);
    expect(describesRecentDeath('Planet in the Solar System', now)).toBe(false);
  });

  it('leaves out deaths and killings and keeps the rest in order', () => {
    const picked = pickTrendingArticles(
      [
        article('Jupiter', 'Fifth planet from the Sun', 1),
        article('Deaths in 2026', '', 2),
        article('Killing of John Doe', '', 3),
        article('Jane Roe', 'American actress (1950–2026)', 4),
        article('Chess', 'Board game', 5),
      ],
      now,
    );
    expect(picked.map((entry) => entry.title)).toEqual(['Jupiter', 'Chess']);
    expect(picked[0]).not.toHaveProperty('description');
  });

  it('pays one bonus per trending card', () => {
    expect(trendingBonus([{ trending: true }, {}, { trending: true }])).toBe(10);
    expect(trendingKey('Ada_Lovelace ')).toBe('ada lovelace');
  });
});

describe('battle bonus', () => {
  it('adds the trending bonus to the winner only', async () => {
    const { battleCoins, WIKI_BATTLE_LOSS_COINS, WIKI_BATTLE_WIN_COINS } =
      await import('./wiki-battle');
    const state = {
      winnerId: 'a',
      reason: 'ko' as const,
      history: [{}],
      players: [
        { id: 'a', deck: [{ trending: true }, { trending: true }, {}] },
        { id: 'b', deck: [{ trending: true }, {}, {}] },
      ],
    };
    expect(battleCoins(state, 'a')).toBe(WIKI_BATTLE_WIN_COINS + 10);
    expect(battleCoins(state, 'b')).toBe(WIKI_BATTLE_LOSS_COINS);
    expect(battleCoins({ ...state, players: undefined }, 'a')).toBe(WIKI_BATTLE_WIN_COINS);
    expect(battleCoins({ ...state, reason: 'forfeit', history: [] }, 'a')).toBe(0);
  });
});
