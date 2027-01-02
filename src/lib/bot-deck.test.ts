import { describe, expect, it } from 'vitest';

import { pickBotDecks, type BotDeckCopy } from './bot-deck';

const copy = (id: string, power: number, pageviews: number, cardId = id): BotDeckCopy => ({
  id,
  cardId,
  power,
  pageviews,
});

describe('pickBotDecks', () => {
  it('brings the best known articles among the decks of the right strength', () => {
    const unknown = [copy('a', 4000, 20), copy('b', 4000, 30), copy('c', 4000, 10)];
    const known = [copy('x', 4000, 9000), copy('y', 4000, 8000), copy('z', 4000, 7000)];
    const [deck] = pickBotDecks([...unknown, ...known], 12_000, 1, () => 0);
    expect(deck!.sort()).toEqual(['x', 'y', 'z']);
  });

  it('never trades a fair fight for a famous card', () => {
    const pool = [
      copy('a', 3000, 20),
      copy('b', 3000, 30),
      copy('c', 3000, 10),
      copy('star', 18_000, 900_000),
    ];
    expect(pickBotDecks(pool, 9000, 1)).toEqual([['a', 'b', 'c']]);
  });

  it('prefers three known cards to one famous card and two unknown ones', () => {
    const pool = [
      copy('famous', 3000, 1_000_000),
      copy('a', 3000, 5),
      copy('b', 3000, 5),
      copy('x', 3000, 5000),
      copy('y', 3000, 5000),
      copy('z', 3000, 5000),
    ];
    const [deck] = pickBotDecks(pool, 9000, 1, () => 0);
    expect(deck).not.toContain('a');
    expect(deck).not.toContain('b');
  });

  it('gives the closest decks when none is near the strength asked for', () => {
    const pool = [copy('a', 1000, 1), copy('b', 1100, 1), copy('c', 1200, 1), copy('d', 1300, 1)];
    expect(pickBotDecks(pool, 40_000, 1)).toEqual([['b', 'c', 'd']]);
  });

  it('never plays two copies of one article', () => {
    const pool = [copy('a', 3000, 1, 'one'), copy('b', 3000, 1, 'one'), copy('c', 3000, 1)];
    expect(pickBotDecks(pool, 9000)).toEqual([]);
  });

  it('does not always bring the same deck, and never the same one twice in a list', () => {
    const pool = Array.from({ length: 12 }, (_, i) => copy(`c${i}`, 3000, 100 * (i + 1)));
    const first = pickBotDecks(pool, 9000, 1, () => 0)[0]!.join();
    const other = pickBotDecks(pool, 9000, 1, () => 0.99)[0]!.join();
    expect(other).not.toBe(first);
    const three = pickBotDecks(pool, 9000, 3).map((deck) => deck.join());
    expect(new Set(three).size).toBe(3);
  });

  it('stays quick with a large collection', () => {
    const pool = Array.from({ length: 400 }, (_, i) => copy(`c${i}`, 2000 + i, i));
    expect(pickBotDecks(pool, 7000)).toHaveLength(3);
  });
});
