import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  battleDeck: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    count: vi.fn(),
    upsert: vi.fn(),
    deleteMany: vi.fn(),
  },
  userCard: { findMany: vi.fn(), count: vi.fn() },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: db }));

import {
  BATTLE_DECK_LIMIT,
  deleteBattleDeck,
  listBattleDecks,
  parseDeckInput,
  saveBattleDeck,
} from './battle-decks';

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
  db.$queryRaw.mockResolvedValue([]);
});

const copy = (id: string, extra: Partial<{ inAuction: boolean }> = {}) => ({
  id,
  inAuction: false,
  ...extra,
  card: {
    id: `card-${id}`,
    displayTitle: `Card ${id}`,
    wikiTitle: `Card ${id}`,
    imageUrl: null,
    customImageUrl: null,
    rarity: 'RARE',
    atk: 100,
    def: 200,
  },
});

describe('parseDeckInput', () => {
  it('accepts a name and three distinct copies, tidying the name', () => {
    expect(parseDeckInput({ name: '  Space   race ', userCardIds: ['a', 'b', 'c'] })).toEqual({
      ok: true,
      input: { name: 'Space race', userCardIds: ['a', 'b', 'c'] },
    });
  });
  it.each([
    [{ name: '', userCardIds: ['a', 'b', 'c'] }, 'Give the deck a name.'],
    [{ name: 'x'.repeat(41), userCardIds: ['a', 'b', 'c'] }, /at most 40/],
    [{ name: 'Deck', userCardIds: ['a', 'b'] }, /exactly three/],
    [{ name: 'Deck', userCardIds: ['a', 'a', 'b'] }, /exactly three/],
    [{ name: 'Deck', userCardIds: ['a', 'b', 3] }, /exactly three/],
    [null, 'Give the deck a name.'],
  ])('rejects %j', (body, error) => {
    const result = parseDeckInput(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(error);
  });
});

describe('listBattleDecks', () => {
  it('drops copies no longer owned and flags busy ones', async () => {
    db.battleDeck.findMany.mockResolvedValue([
      { id: 'd1', name: 'Main', userCardIds: ['a', 'b', 'gone'], updatedAt: new Date(0) },
    ]);
    db.userCard.findMany.mockResolvedValue([copy('a'), copy('b', { inAuction: true })]);
    const [deck] = await listBattleDecks('u1');
    expect(deck).toMatchObject({ id: 'd1', name: 'Main', missing: 1 });
    expect(deck!.cards.map((c) => [c.userCardId, c.unavailable])).toEqual([
      ['a', null],
      ['b', 'Auction'],
    ]);
    expect(db.userCard.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['a', 'b', 'gone'] }, userId: 'u1' } }),
    );
  });

  it('reports battle locks, and lets a card offered in a trade battle', async () => {
    db.battleDeck.findMany.mockResolvedValue([
      { id: 'd1', name: 'Main', userCardIds: ['a'], updatedAt: new Date(0) },
    ]);
    db.userCard.findMany.mockResolvedValue([copy('a')]);
    db.$queryRaw.mockResolvedValue([{ userCardId: 'a', reason: 'Active battle' }]);
    const [deck] = await listBattleDecks('u1');
    expect(deck!.cards[0]!.unavailable).toBe('Active battle');
    db.$queryRaw.mockResolvedValue([{ userCardId: 'a', reason: 'Pending trade' }]);
    const [offered] = await listBattleDecks('u1');
    expect(offered!.cards[0]!.unavailable).toBeNull();
  });
});

describe('saveBattleDeck', () => {
  const input = { name: 'Main', userCardIds: ['a', 'b', 'c'] };

  it('refuses copies the player does not own', async () => {
    db.userCard.count.mockResolvedValue(2);
    expect(await saveBattleDeck('u1', input)).toEqual({ kind: 'not_owned' });
    expect(db.battleDeck.upsert).not.toHaveBeenCalled();
  });

  it('refuses a new deck past the limit but replaces one with the same name', async () => {
    db.userCard.count.mockResolvedValue(3);
    db.battleDeck.count.mockResolvedValue(BATTLE_DECK_LIMIT);
    db.battleDeck.findUnique.mockResolvedValueOnce(null);
    expect(await saveBattleDeck('u1', input)).toEqual({ kind: 'limit' });

    db.battleDeck.findUnique.mockResolvedValueOnce({ id: 'd1' });
    db.battleDeck.upsert.mockResolvedValue({ id: 'd1', name: 'Main' });
    expect(await saveBattleDeck('u1', input)).toEqual({
      kind: 'ok',
      deck: { id: 'd1', name: 'Main' },
    });
    expect(db.battleDeck.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { userCardIds: ['a', 'b', 'c'] } }),
    );
  });
});

describe('deleteBattleDeck', () => {
  it('deletes only the player’s own deck', async () => {
    db.battleDeck.deleteMany.mockResolvedValue({ count: 0 });
    expect(await deleteBattleDeck('u1', 'd9')).toBe(false);
    expect(db.battleDeck.deleteMany).toHaveBeenCalledWith({ where: { id: 'd9', userId: 'u1' } });
  });
});
