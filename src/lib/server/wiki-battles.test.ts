import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_GRACE_MS,
  DEFENSE_QUESTION_MS,
  PARTY_GRACE_MS,
  TIMED_OUT,
  type BattleCard,
  type BattleState,
  type PartyState,
} from '@/lib/wiki-battle';
import { battleAction, challengeFriend, createParty, partyAction } from '@/lib/server/wiki-battles';
import { prisma } from '@/lib/prisma';
import { loadTriviaQuizzes, markTriviaSeen } from '@/lib/server/trivia';
import { requestTriviaFor, waitForTrivia } from '@/lib/server/trivia-on-demand';
import { applyBattleRating } from '@/lib/server/battle-ladder';
import { recordGuildActivity } from '@/lib/server/guild-activity';
import { trendingTitleKeys } from '@/lib/server/trending';
import { linkedTitles } from '@/lib/server/linked-cards';
import type * as TriviaModule from '@/lib/server/trivia';
import { getArticlePlainText } from '@/lib/wikipedia';
import type * as WikipediaModule from '@/lib/wikipedia';
import type { BattleQuizQuestion } from '@/lib/battles';

const cachedQuestion = (id: string): BattleQuizQuestion => ({
  id: `trivia-${id}`,
  prompt: `Cached question ${id}?`,
  options: ['Right', 'Wrong 1', 'Wrong 2', 'Wrong 3'],
  answerIndex: 0,
});
const mockTrivia = (entries: Record<string, BattleQuizQuestion[]>) =>
  vi
    .mocked(loadTriviaQuizzes)
    .mockImplementation(
      async (ids) =>
        new Map(ids.filter((id) => entries[id]).map((id) => [id, entries[id]!] as const)),
    );

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/trending', () => ({ trendingTitleKeys: vi.fn(async () => new Set()) }));
vi.mock('@/lib/wikipedia', async (importOriginal) => ({
  ...(await importOriginal<typeof WikipediaModule>()),
  getArticlePlainText: vi.fn(async () => ''),
}));
vi.mock('@/lib/server/linked-cards', () => ({ linkedTitles: vi.fn(async () => new Set()) }));
vi.mock('@/lib/server/guild-activity', () => ({ recordGuildActivity: vi.fn() }));
vi.mock('@/lib/server/trivia-on-demand', () => ({
  requestTriviaFor: vi.fn(),
  waitForTrivia: vi.fn(async () => {}),
}));
vi.mock('@/lib/server/battle-ladder', () => ({
  applyBattleRating: vi.fn(async () => ({
    season: '2026-12',
    rated: true,
    changes: [
      { userId: 'a', before: 1000, after: 980 },
      { userId: 'b', before: 1000, after: 1020 },
    ],
  })),
  ladderStanding: vi.fn(async () => null),
}));
vi.mock('@/lib/server/trivia', async (importOriginal) => ({
  ...(await importOriginal<typeof TriviaModule>()),
  loadTriviaQuizzes: vi.fn(async () => new Map()),
  markTriviaSeen: vi.fn(async () => {}),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: vi.fn(),
    wikiBattle: { findUnique: vi.fn() },
    wikiParty: { findUnique: vi.fn() },
    packDrawCounter: { findMany: vi.fn(async () => [{ rarity: 'COMMON', nextSlot: 9 }]) },
    // Other articles, whose descriptions are the wrong options.
    $queryRaw: vi.fn(async () =>
      [
        'Baked pasta dish made with ground beef',
        'Chemical element found in volcanic rock',
        'Series of water waves caused by earthquakes',
        'Unfair lending practice of some banks',
      ].map((description, n) => ({
        title: `Other ${n}`,
        snippet: description,
        description,
        categories: [],
      })),
    ),
    userCard: { findMany: vi.fn(async () => []) },
    user: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => ({ blockedWords: [] })),
    },
  },
}));

/** Three questions of the kind the game builds itself. */
const built: BattleQuizQuestion[] = [0, 1, 2].map((n) => ({
  id: `article-${n}`,
  prompt: `What is Earth, take ${n}?`,
  options: ['Terrestrial planet', 'Moon of Mars', 'Dwarf star', 'Gas giant'],
  answerIndex: 0,
  explanation: 'Earth is a terrestrial planet.',
}));

const card: BattleCard = {
  id: 'earth',
  copyId: 'c1',
  title: 'Earth',
  image: null,
  rarity: 'RARE',
  atk: 4925,
  def: 10000,
  snippet:
    'Earth is a terrestrial planet with extensive oceans and continents. Its atmosphere protects organisms from radiation. The surface supports diverse ecosystems.',
};
const fighter = (id: string) => ({
  id,
  username: id,
  deck: [] as BattleCard[],
  hp: 0,
  maxHp: 0,
  used: [] as string[],
});
const freshBattle = (): BattleState => ({
  players: [fighter('a'), fighter('b')],
  turnUserId: null,
  quizzes: {},
  pending: null,
  history: [],
  winnerId: null,
  reason: null,
});

let battle: {
  id: string;
  challengerId: string;
  opponentId: string;
  status: string;
  cardIds: string[];
  state: BattleState;
  expiresAt: Date;
};
let party: {
  id: string;
  code: string;
  hostId: string;
  status: string;
  state: PartyState;
  expiresAt: Date;
};
let tx: ReturnType<typeof fakeTx>;

function fakeTx() {
  return {
    $queryRaw: vi.fn(async (sql: unknown): Promise<unknown[]> =>
      // One free copy of each article, to see whether a deck can be built.
      String(sql).includes('DISTINCT ON ("cardId")')
        ? ['a1', 'a2', 'a3'].map((id) => ({ id, cardId: id }))
        : [],
    ),
    $executeRaw: vi.fn(async () => 1),
    friendship: { findFirst: vi.fn(async () => ({ id: 'friend' })) },
    userBlock: { findMany: vi.fn(async () => []) },
    user: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        username: where.id,
        subscriptionTier: 'FREE',
        subscriptionExpiresAt: null,
      })),
      update: vi.fn(),
    },
    wikiBattle: {
      findUnique: vi.fn(async () => structuredClone(battle)),
      count: vi.fn(async () => 0),
      findFirst: vi.fn(async (): Promise<{ id: string } | null> => null),
      create: vi.fn(async () => ({ id: 'new' })),
      update: vi.fn(async ({ data }: { data: Partial<typeof battle> }) => {
        Object.assign(battle, data);
        return battle;
      }),
      findMany: vi.fn(async () => (battle.status === 'completed' ? [battle] : [])),
    },
    wikiParty: {
      findUnique: vi.fn(async () => structuredClone(party)),
      count: vi.fn(async () => 0),
      createMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async ({ data }: { data: Partial<typeof party> }) => {
        Object.assign(party, data);
        return party;
      }),
    },
    auction: { findFirst: vi.fn(async () => null) },
    userCard: {
      updateMany: vi.fn(async () => ({ count: 3 })),
      findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] } } }) =>
        (where.id?.in ?? ['a1', 'a2', 'a3']).map((id) => ({
          id,
          userId: id.startsWith('b') ? 'b' : 'a',
          inAuction: false,
          card: {
            id,
            displayTitle: card.title,
            wikiTitle: card.title,
            imageUrl: null,
            customImageUrl: null,
            rarity: card.rarity,
            atk: card.atk,
            def: card.def,
            snippet: card.snippet,
            extract: '',
          },
        })),
      ),
    },
    card: { findMany: vi.fn(async () => []) },
    packDrawCounter: { findMany: vi.fn(async () => []) },
    packDrawSlot: { findMany: vi.fn(async () => []) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockTrivia({});
  battle = {
    id: 'match',
    challengerId: 'a',
    opponentId: 'b',
    status: 'pending',
    cardIds: [],
    state: freshBattle(),
    expiresAt: new Date(Date.now() + 3600000),
  };
  party = {
    id: 'group',
    code: 'ABC234',
    hostId: 'a',
    status: 'lobby',
    expiresAt: new Date(Date.now() + 3600000),
    state: {
      players: [{ id: 'a', username: 'a', card: null, score: 0 }],
      questions: [],
      index: 0,
      phase: 'lobby',
      endsAt: null,
      answers: {},
      reveal: null,
    },
  };
  tx = fakeTx();
  vi.mocked(prisma.$transaction).mockImplementation(
    async (callback) =>
      (callback as unknown as (tx: ReturnType<typeof fakeTx>) => unknown)(tx) as never,
  );
  vi.mocked(prisma.wikiBattle.findUnique).mockImplementation((async () =>
    structuredClone(battle)) as never);
  vi.mocked(prisma.wikiParty.findUnique).mockImplementation((async () =>
    structuredClone(party)) as never);
});

describe('battle persistence and permissions', () => {
  it('opens the challenge already waiting between two players instead of stacking another', async () => {
    tx.wikiBattle.findFirst.mockResolvedValueOnce({ id: 'open' });
    await expect(challengeFriend('b', 'a')).resolves.toEqual({ id: 'open', waiting: true });
    expect(tx.wikiBattle.create).not.toHaveBeenCalled();
  });

  it('follows the receiver privacy setting and serializes the daily quota by user', async () => {
    await expect(challengeFriend('a', 'b')).resolves.toEqual({ id: 'new' });
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.wikiBattle.create.mock.calls[0]).toBeDefined();
    // Not friends, receiver limited challenges to friends.
    tx.friendship.findFirst.mockResolvedValueOnce(null as never);
    await expect(challengeFriend('a', 'b')).rejects.toMatchObject({ status: 403 });
    // Not friends, receiver open to anyone.
    tx.friendship.findFirst.mockResolvedValueOnce(null as never);
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'b',
      username: 'b',
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      allowStrangerChallenges: true,
    } as never);
    await expect(challengeFriend('a', 'b')).resolves.toEqual({ id: 'new' });
    // A player run by the game takes any challenge.
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'b',
      username: 'b',
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      isBot: true,
      allowStrangerChallenges: false,
    } as never);
    await expect(challengeFriend('a', 'b')).resolves.toEqual({ id: 'new' });
    // The house account is never challenged this way, even by friends.
    tx.user.findUnique.mockResolvedValueOnce({
      id: 'b',
      username: 'b',
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      isHouse: true,
      allowStrangerChallenges: true,
    } as never);
    await expect(challengeFriend('a', 'b')).rejects.toMatchObject({ status: 403 });
    tx.wikiBattle.count.mockResolvedValueOnce(3);
    await expect(challengeFriend('a', 'b')).rejects.toMatchObject({ status: 429 });
  });
  it('requires membership and allows acceptance without a deck or quota charge', async () => {
    await expect(battleAction('match', 'stranger', { action: 'read' })).rejects.toMatchObject({
      status: 403,
    });
    await expect(battleAction('match', 'a', { action: 'accept' })).rejects.toThrow(
      'invited player',
    );
    const view = await battleAction('match', 'b', { action: 'accept' });
    expect(view.status).toBe('deck_selection');
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.wikiBattle.count).not.toHaveBeenCalled();
  });
  it('locks decks after acceptance, snapshots stats, and prepares quizzes only when both are ready', async () => {
    battle.status = 'deck_selection';
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    expect(battle.state.quizzes).toEqual({});
    expect(battle.cardIds).toEqual(['a1', 'a2', 'a3']);
    const view = await battleAction('match', 'b', {
      action: 'submit_deck',
      cardIds: ['b1', 'b2', 'b3'],
    });
    expect(view.status).toBe('active');
    expect(view.players[0]!.hp).toBe(30000);
    expect(Object.keys(battle.state.quizzes)).toHaveLength(6);
    expect(['a', 'b']).toContain(view.turnUserId);
    expect(JSON.stringify(view)).not.toContain('answerIndex');
    await expect(
      battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] }),
    ).rejects.toThrow('already locked');
  });
  it('flames trending cards when the deck locks', async () => {
    vi.mocked(trendingTitleKeys).mockResolvedValueOnce(new Set([card.title.toLowerCase()]));
    battle.status = 'deck_selection';
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    const deckA = battle.state.players.find((p) => p.id === 'a')!.deck;
    expect(deckA.every((c) => c.trending === true)).toBe(true);
    await battleAction('match', 'b', { action: 'submit_deck', cardIds: ['b1', 'b2', 'b3'] });
    const deckB = battle.state.players.find((p) => p.id === 'b')!.deck;
    expect(deckB.some((c) => c.trending)).toBe(false);
  });
  it('gives +10% attack to deck cards linked on Wikipedia, and still locks when the check fails', async () => {
    // The first read looks for summaries too short for a question.
    vi.mocked(prisma.userCard.findMany).mockResolvedValueOnce([]);
    vi.mocked(prisma.userCard.findMany).mockResolvedValueOnce([
      { card: { wikiTitle: 'Earth' } },
    ] as never);
    vi.mocked(linkedTitles).mockResolvedValueOnce(new Set(['Earth']));
    battle.status = 'deck_selection';
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    expect(vi.mocked(prisma.userCard.findMany).mock.calls[0]![0]).toMatchObject({
      where: { id: { in: ['a1', 'a2', 'a3'] }, userId: 'a' },
    });
    const deckA = battle.state.players.find((p) => p.id === 'a')!.deck;
    expect(deckA.every((c) => c.linked === true)).toBe(true);
    vi.mocked(linkedTitles).mockRejectedValueOnce(new Error('Wikipedia is down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = await battleAction('match', 'b', {
      action: 'submit_deck',
      cardIds: ['b1', 'b2', 'b3'],
    });
    error.mockRestore();
    expect(view.status).toBe('active');
    expect(battle.state.players.find((p) => p.id === 'b')!.deck.some((c) => c.linked)).toBe(false);
  });
  it('can lock a deck first and give the linked cards their bonus while the other player picks', async () => {
    const linkedEarth = () => {
      vi.mocked(prisma.userCard.findMany).mockResolvedValueOnce([]);
      // Its wrong options, then its links once the deck is locked.
      vi.mocked(prisma.userCard.findMany).mockResolvedValueOnce([]);
      vi.mocked(prisma.userCard.findMany).mockResolvedValueOnce([
        { card: { wikiTitle: 'Earth' } },
      ] as never);
      vi.mocked(linkedTitles).mockResolvedValueOnce(new Set(['Earth']));
    };
    const deckOf = (player: string) => battle.state.players.find((p) => p.id === player)!.deck;
    battle.status = 'deck_selection';
    linkedEarth();
    const later = { linksLater: true };
    await battleAction('match', 'b', { action: 'submit_deck', cardIds: ['b1', 'b2', 'b3'] }, later);
    expect(deckOf('b').every((c) => c.linked === true)).toBe(true);
    // Too late: the battle has begun, and a card keeps the strength it was shown with.
    linkedEarth();
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] }, later);
    expect(battle.status).toBe('active');
    expect(deckOf('a').some((c) => c.linked)).toBe(false);
  });
  it('asks cached trivia first and fills the rest from the article', async () => {
    mockTrivia({ a1: [cachedQuestion('1')], b2: [cachedQuestion('3'), cachedQuestion('4')] });
    battle.status = 'deck_selection';
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    await battleAction('match', 'b', { action: 'submit_deck', cardIds: ['b1', 'b2', 'b3'] });
    const ids = (copyId: string) => battle.state.quizzes[copyId]!.map((q) => q.id);
    expect(ids('a1')).toEqual(['trivia-1', expect.stringMatching(/^article-/)]);
    expect(ids('b2')).toEqual(['trivia-3', 'trivia-4']);
    expect(ids('a2').every((id) => id.startsWith('article-'))).toBe(true);
  });
  it('asks more questions for rarer cards, up to five for Legendary', async () => {
    const rarities: Record<string, BattleCard['rarity']> = {
      a1: 'LEGENDARY',
      a2: 'COMMON',
      a3: 'SUPER_RARE',
    };
    const base = tx.userCard.findMany.getMockImplementation()!;
    tx.userCard.findMany.mockImplementation((async (args: { where: { id: { in: string[] } } }) =>
      ((await base(args)) as Array<{ id: string; card: { rarity: BattleCard['rarity'] } }>).map(
        (row) => ({
          ...row,
          card: { ...row.card, rarity: rarities[row.id] ?? row.card.rarity },
        }),
      )) as never);
    mockTrivia({
      a1: ['1', '2', '3', '4', '5', '6'].map((id) => cachedQuestion(id)),
      a2: [cachedQuestion('7'), cachedQuestion('8')],
    });
    battle.status = 'deck_selection';
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    await battleAction('match', 'b', { action: 'submit_deck', cardIds: ['b1', 'b2', 'b3'] });
    // Each deck is picked for the opponent who answers it, with its own counts.
    const deckA = vi
      .mocked(loadTriviaQuizzes)
      .mock.calls.find(([ids, , , viewer]) => viewer === 'b' && ids.includes('a1'));
    expect(deckA).toBeDefined();
    const perCard = deckA![1];
    expect(typeof perCard === 'function' ? perCard('a1') : perCard).toBe(5);
    expect(typeof perCard === 'function' ? perCard('a2') : perCard).toBe(1);
    const quiz = (copyId: string) => battle.state.quizzes[copyId]!;
    expect(quiz('a1')).toHaveLength(5);
    expect(quiz('a1').every((q) => q.id.startsWith('trivia-'))).toBe(true);
    expect(quiz('a2').map((q) => q.id)).toEqual(['trivia-7']);
    expect(quiz('a3').length).toBeLessThanOrEqual(3);
  });
  it('accepts a card without article text when it has enough cached trivia', async () => {
    battle.status = 'deck_selection';
    tx.userCard.findMany.mockImplementation((async ({
      where,
    }: {
      where: { id: { in: string[] } };
    }) =>
      where.id.in.map((id) => ({
        id,
        userId: 'a',
        inAuction: false,
        card: {
          id,
          displayTitle: card.title,
          wikiTitle: card.title,
          imageUrl: null,
          customImageUrl: null,
          rarity: card.rarity,
          atk: card.atk,
          def: card.def,
          snippet: '',
          extract: '',
        },
      }))) as never);
    const lock = () =>
      battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    await expect(lock()).rejects.toThrow('too short to make a question');
    vi.stubEnv('ANTHROPIC_API_KEY', 'test');
    await expect(lock()).rejects.toThrow('no quiz questions yet');
    vi.unstubAllEnvs();
    // The rejected cards get their trivia written for the next try.
    expect(requestTriviaFor).toHaveBeenCalledWith(['a1'], { viewerId: 'b' });
    mockTrivia(
      Object.fromEntries(
        ['a1', 'a2', 'a3'].map((id) => [id, [cachedQuestion(`${id}x`), cachedQuestion(`${id}y`)]]),
      ),
    );
    await expect(
      battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] }),
    ).resolves.toBeDefined();
  });
  it('reads more of the article when a summary is too short for a question', async () => {
    battle.status = 'deck_selection';
    const base = tx.userCard.findMany.getMockImplementation()!;
    const short = async (args: { where: { id: { in: string[] } } }) =>
      ((await base(args)) as Array<{ id: string; card: object }>).map((row) =>
        row.id === 'a1'
          ? { ...row, card: { ...row.card, snippet: 'Earth is a planet.', extract: '' } }
          : row,
      );
    tx.userCard.findMany.mockImplementation(short as never);
    // Once for the short summaries, once for the links between the cards.
    const chosen = (await short({ where: { id: { in: ['a1', 'a2', 'a3'] } } })) as never;
    vi.mocked(prisma.userCard.findMany).mockResolvedValueOnce(chosen).mockResolvedValueOnce(chosen);
    vi.mocked(getArticlePlainText).mockClear();
    vi.mocked(getArticlePlainText).mockResolvedValueOnce(`== History ==\n${card.snippet}`);
    await battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] });
    expect(getArticlePlainText).toHaveBeenCalledTimes(1);
    const locked = battle.state.players.find((p) => p.id === 'a')!.deck[0]!;
    expect(locked.snippet).toContain(card.snippet);
    expect(locked.snippet).not.toContain('==');
  });
  it('rejects duplicate decks, wrong ownership, and auctioned cards', async () => {
    battle.status = 'deck_selection';
    await expect(
      battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a1', 'a2'] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      battleAction('match', 'a', { action: 'submit_deck', cardIds: ['b1', 'b2', 'b3'] }),
    ).rejects.toMatchObject({ status: 403 });
    tx.auction.findFirst.mockResolvedValueOnce({ id: 'auction' } as never);
    await expect(
      battleAction('match', 'a', { action: 'submit_deck', cardIds: ['a1', 'a2', 'a3'] }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('persists each answer, makes a retried choice immutable, and rejects attacker answers', async () => {
    battle.status = 'active';
    battle.state.players[0].deck = [card];
    battle.state.players[1].hp = 10000;
    battle.state.turnUserId = 'a';
    battle.state.quizzes.c1 = built;
    await battleAction('match', 'a', { action: 'submit_attack', cardId: 'c1' });
    expect(markTriviaSeen).not.toHaveBeenCalled();
    const q = battle.state.quizzes.c1![0]!;
    const answer = {
      action: 'submit_single_answer' as const,
      cardId: 'c1',
      questionId: q.id,
      answer: q.answerIndex,
    };
    await expect(battleAction('match', 'a', answer)).rejects.toThrow('defend');
    await expect(battleAction('match', 'b', answer)).rejects.toThrow('Open the question');
    await expect(
      battleAction('match', 'a', { action: 'open_question', cardId: 'c1' }),
    ).rejects.toThrow('defend');
    const opened = await battleAction('match', 'b', { action: 'open_question', cardId: 'c1' });
    expect(opened.pending!.questions.map((question) => question.id)).toEqual([q.id]);
    // The defender is the one asked, so their history records the questions.
    expect(markTriviaSeen).toHaveBeenCalledWith('b', battle.state.quizzes.c1, tx);
    const first = await battleAction('match', 'b', answer);
    const second = await battleAction('match', 'b', { ...answer, answer: (q.answerIndex + 1) % 4 });
    expect(second.pending!.answers).toEqual(first.pending!.answers);
    expect(second.pending!.answers).toHaveLength(1);
    expect(second.pending!.answers[0]!.correctOption).toBe(q.answerIndex);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('asks the questions written for this battle, picked when the defender opens the first', async () => {
    battle.status = 'active';
    battle.state.players[0].deck = [card];
    for (const player of battle.state.players) {
      player.hp = 10000;
      player.maxHp = 10000;
    }
    battle.state.turnUserId = 'a';
    battle.state.quizzes.c1 = [built[0]!, { ...built[1]!, id: 'article-what' }];
    await battleAction('match', 'a', { action: 'submit_attack', cardId: 'c1' });
    // Asked for again in case the first run failed.
    expect(requestTriviaFor).toHaveBeenCalledWith(['earth'], { viewerId: 'b' });
    mockTrivia({ earth: [cachedQuestion('new')] });
    await battleAction('match', 'b', { action: 'open_question', cardId: 'c1' });
    expect(waitForTrivia).toHaveBeenCalledWith('earth', 'b');
    // Written questions first; "What is it?" never sits beside one.
    expect(battle.state.quizzes.c1!.map((q) => q.id)).toEqual(['trivia-new', 'article-0']);
    expect(loadTriviaQuizzes).toHaveBeenCalledWith(['earth'], 2, expect.any(Function), 'b', tx);
    expect(markTriviaSeen).toHaveBeenCalledWith('b', battle.state.quizzes.c1, tx);
    // Opened again, it stays as it is and nobody waits.
    vi.mocked(waitForTrivia).mockClear();
    mockTrivia({ earth: [cachedQuestion('later')] });
    await battleAction('match', 'b', { action: 'open_question', cardId: 'c1' });
    expect(battle.state.quizzes.c1![0]!.id).toBe('trivia-new');
    expect(waitForTrivia).not.toHaveBeenCalled();
  });
  it('keeps the first clock when a question is reopened and counts late answers as misses', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(1_000_000);
      battle.status = 'active';
      battle.state.players[0].deck = [card];
      for (const player of battle.state.players) {
        player.hp = 10000;
        player.maxHp = 10000;
      }
      battle.state.turnUserId = 'a';
      battle.state.quizzes.c1 = [cachedQuestion('one'), cachedQuestion('two')];
      await battleAction('match', 'a', { action: 'submit_attack', cardId: 'c1' });
      await battleAction('match', 'b', { action: 'open_question', cardId: 'c1' });
      vi.setSystemTime(1_015_000);
      const reopened = await battleAction('match', 'b', { action: 'open_question', cardId: 'c1' });
      expect(reopened.pending!.openedAt).toBe(1_000_000);
      expect(reopened.serverTime).toBe(1_015_000);
      // Past the clock and its grace, the right answer no longer counts.
      vi.setSystemTime(1_000_000 + DEFENSE_QUESTION_MS + DEFENSE_GRACE_MS + 1);
      const late = await battleAction('match', 'b', {
        action: 'submit_single_answer',
        cardId: 'c1',
        questionId: 'trivia-one',
        answer: 0,
      });
      expect(late.pending!.answers).toEqual([
        { questionId: 'trivia-one', submitted: TIMED_OUT, correctOption: 0 },
      ]);
      expect(late.pending!.openedAt).toBeNull();
      // An abandoned question resolves on the next read, whoever reads it.
      await battleAction('match', 'b', { action: 'open_question', cardId: 'c1' });
      vi.setSystemTime(1_100_000);
      const read = await battleAction('match', 'a', { action: 'read' });
      expect(read.pending).toBeNull();
      expect(read.history[0]).toMatchObject({ correct: 0, total: 2, damage: card.atk });
      expect(read.turnUserId).toBe('b');
    } finally {
      vi.useRealTimers();
    }
  });
  it('settles a forfeit before the first attack once, pays no one, and releases cards', async () => {
    battle.status = 'deck_selection';
    battle.cardIds = ['a1'];
    battle.state.players[0].deck = [{ ...card, categories: ['Planets'] }];
    const view = await battleAction('match', 'a', { action: 'forfeit' });
    expect(view).toMatchObject({
      status: 'completed',
      winnerId: 'b',
      reason: 'forfeit',
    });
    // The record is kept for good: without the articles the questions are written from.
    expect(JSON.stringify(battle.state)).not.toContain('planet from the Sun');
    expect(battle.state.players[0].deck[0]).not.toHaveProperty('categories');
    expect(tx.user.update).not.toHaveBeenCalled();
    await expect(battleAction('match', 'a', { action: 'forfeit' })).rejects.toThrow(
      'already ended',
    );
    await battleAction('match', 'b', { action: 'read' });
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(recordGuildActivity).not.toHaveBeenCalled();
    expect(battle.cardIds).toEqual([]);
  });
  it('pays only the winner when a battle is forfeited after an attack', async () => {
    battle.status = 'active';
    battle.state.history.push({
      attackerId: 'b',
      defenderId: 'a',
      card,
      correct: 1,
      total: 2,
      damage: 100,
      hpBefore: 1000,
      hpAfter: 900,
    });
    const view = await battleAction('match', 'a', { action: 'forfeit' });
    expect(tx.user.update.mock.calls).toEqual([
      [
        {
          where: { id: 'b' },
          select: { id: true },
          data: { coins: { increment: 50 }, coinReason: expect.stringMatching(/^battle:/) },
        },
      ],
    ]);
    // The win also scores for the winner's guild and the weekly board, once.
    expect(vi.mocked(recordGuildActivity).mock.calls).toEqual([
      [tx, 'b', 'wikibattle:match', 'BATTLE', 500, expect.any(Date)],
    ]);
    // Rated once, inside the completing transaction, and stored on the battle.
    expect(applyBattleRating).toHaveBeenCalledOnce();
    expect(vi.mocked(applyBattleRating).mock.calls[0]![1]).toBe('match');
    expect(battle).toMatchObject({ ratingSeason: '2026-12', rating: { rated: true } });
    expect(view.rating).toMatchObject({ rated: true });
    // Reading the finished battle returns the stored result without rating it again.
    const again = await battleAction('match', 'b', { action: 'read' });
    expect(applyBattleRating).toHaveBeenCalledOnce();
    expect(recordGuildActivity).toHaveBeenCalledOnce();
    expect(again.rating).toMatchObject({ season: '2026-12', rated: true });
  });
  it('scores 100 guild points, not 500, for beating a player run by the game', async () => {
    tx.user.findMany.mockResolvedValue([{ id: 'b', username: 'b', isBot: true }] as never);
    battle.status = 'active';
    battle.state.history.push({
      attackerId: 'a',
      defenderId: 'b',
      card,
      correct: 0,
      total: 2,
      damage: 100,
      hpBefore: 1000,
      hpAfter: 900,
    });
    await battleAction('match', 'b', { action: 'forfeit' });
    // The player keeps the usual coins; the bot earns none.
    expect(tx.user.update.mock.calls).toEqual([
      [
        {
          where: { id: 'a' },
          select: { id: true },
          data: { coins: { increment: 50 }, coinReason: expect.stringMatching(/^battle:/) },
        },
      ],
    ]);
    expect(vi.mocked(recordGuildActivity).mock.calls).toEqual([
      [tx, 'a', 'wikibattle:match', 'BATTLE', 100, expect.any(Date)],
    ]);
  });
  it('makes bot battles past the daily rewarded ones practice: no coins, no points', async () => {
    tx.user.findMany.mockResolvedValue([{ id: 'b', username: 'b', isBot: true }] as never);
    // Three earlier battles against bots today: a free player's rewarded ones are used.
    tx.wikiBattle.count.mockResolvedValue(3);
    battle.status = 'active';
    battle.state.history.push({
      attackerId: 'a',
      defenderId: 'b',
      card,
      correct: 0,
      total: 2,
      damage: 100,
      hpBefore: 1000,
      hpAfter: 900,
    });
    const view = await battleAction('match', 'b', { action: 'forfeit' });
    expect(view.practice).toEqual(['a']);
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(recordGuildActivity).not.toHaveBeenCalled();
  });
  it.each([
    { earlier: 5, coins: 50, points: 1, practice: [], scoreOnly: [] },
    { earlier: 6, coins: 0, points: 1, practice: [], scoreOnly: ['a'] },
    { earlier: 19, coins: 0, points: 1, practice: [], scoreOnly: ['a'] },
    { earlier: 20, coins: 0, points: 0, practice: ['a'], scoreOnly: [] },
  ])(
    'gives a PRO member $coins coins after $earlier bot battles today',
    async ({ earlier, coins, points, practice, scoreOnly }) => {
      tx.user.findMany.mockResolvedValue([{ id: 'b', username: 'b', isBot: true }] as never);
      tx.user.findUnique.mockImplementation((async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        username: where.id,
        subscriptionTier: 'PRO',
        subscriptionExpiresAt: null,
      })) as never);
      tx.wikiBattle.count.mockResolvedValue(earlier);
      battle.status = 'active';
      battle.state.history.push({
        attackerId: 'a',
        defenderId: 'b',
        card,
        correct: 0,
        total: 2,
        damage: 100,
        hpBefore: 1000,
        hpAfter: 900,
      });
      const view = await battleAction('match', 'b', { action: 'forfeit' });
      expect(view).toMatchObject({ practice, scoreOnly });
      expect(tx.user.update.mock.calls.map(([call]) => call.data)).toEqual(
        coins > 0
          ? [{ coins: { increment: coins }, coinReason: expect.stringMatching(/^battle:/) }]
          : [],
      );
      expect(recordGuildActivity).toHaveBeenCalledTimes(points);
    },
  );
  it.each([
    { earlier: 0, coins: 13 },
    { earlier: 3, coins: 0 },
  ])(
    'pays $coins for a fourth battle of the day after $earlier paid in part, without points',
    async ({ earlier, coins }) => {
      tx.wikiBattle.count.mockImplementation((async ({ where }: { where: unknown }) =>
        JSON.stringify(where).includes('reducedPay') ? earlier : 3) as never);
      battle.status = 'active';
      battle.state.history.push({
        attackerId: 'a',
        defenderId: 'b',
        card,
        correct: 0,
        total: 2,
        damage: 100,
        hpBefore: 1000,
        hpAfter: 900,
      });
      const view = await battleAction('match', 'b', { action: 'forfeit' });
      expect(view).toMatchObject({
        winnerId: 'a',
        practice: ['a', 'b'],
        reducedPay: coins > 0,
      });
      expect(tx.user.update.mock.calls.map(([call]) => call.data)).toEqual(
        coins > 0
          ? [{ coins: { increment: coins }, coinReason: expect.stringMatching(/^battle:/) }]
          : [],
      );
      expect(recordGuildActivity).not.toHaveBeenCalled();
    },
  );
  it('lets a player battle a player run by the game with no daily challenge left', async () => {
    tx.wikiBattle.count.mockResolvedValue(3);
    tx.user.findUnique.mockImplementation((async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      username: where.id,
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      isBot: where.id === 'b',
    })) as never);
    await expect(challengeFriend('a', 'b')).resolves.toEqual({ id: 'new' });
    // The challenge count only looks at battles against players.
    expect(tx.wikiBattle.count).not.toHaveBeenCalled();
  });
  it('cancels an invitation nobody accepted within 24 hours', async () => {
    battle.expiresAt = new Date(0);
    const view = await battleAction('match', 'b', { action: 'read' });
    expect(view.status).toBe('cancelled');
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('ends as an unpaid draw when the clock runs out before anyone attacks', async () => {
    battle.expiresAt = new Date(0);
    battle.status = 'active';
    battle.state.turnUserId = 'a';
    const view = await battleAction('match', 'a', { action: 'read' });
    expect(view).toMatchObject({ status: 'completed', winnerId: null, reason: 'timeout' });
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(recordGuildActivity).not.toHaveBeenCalled();
    expect(applyBattleRating).not.toHaveBeenCalled();
    expect(battle.cardIds).toEqual([]);
  });
  it('makes the idle player lose once an attack has been made, paying the winner once', async () => {
    battle.expiresAt = new Date(0);
    battle.status = 'active';
    battle.state.history.push({
      attackerId: 'a',
      defenderId: 'b',
      card,
      correct: 0,
      total: 2,
      damage: 100,
      hpBefore: 1000,
      hpAfter: 900,
    });
    battle.state.turnUserId = 'b';
    const view = await battleAction('match', 'a', { action: 'read' });
    expect(view).toMatchObject({ status: 'completed', winnerId: 'a', reason: 'timeout' });
    expect(tx.user.update.mock.calls).toEqual([
      [
        {
          where: { id: 'a' },
          select: { id: true },
          data: { coins: { increment: 50 }, coinReason: expect.stringMatching(/^battle:/) },
        },
      ],
    ]);
    expect(vi.mocked(recordGuildActivity).mock.calls).toEqual([
      // Dated when the clock ran out, not when the battle was closed.
      [tx, 'a', 'wikibattle:match', 'BATTLE', 500, new Date(0)],
    ]);
    await battleAction('match', 'b', { action: 'read' });
    expect(tx.user.update).toHaveBeenCalledOnce();
  });
  it('makes a defender who never answers the first attack lose', async () => {
    battle.expiresAt = new Date(0);
    battle.status = 'active';
    battle.state.turnUserId = 'a';
    battle.state.pending = { cardId: 'c1', attackerId: 'a', answers: [], openedAt: null };
    const view = await battleAction('match', 'b', { action: 'read' });
    expect(view).toMatchObject({ status: 'completed', winnerId: 'a', reason: 'timeout' });
    expect(view.pending).toBeNull();
  });
  it('restarts the 24-hour clock when the move passes to the other player', async () => {
    const before = battle.expiresAt.getTime();
    const view = await battleAction('match', 'b', { action: 'accept' });
    expect(view.status).toBe('deck_selection');
    expect(battle.expiresAt.getTime()).toBeGreaterThan(before);
    expect(battle.expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    // Reading changes nothing, so it never buys time.
    battle.expiresAt = new Date(Date.now() + 3_600_000);
    const held = battle.expiresAt.getTime();
    await battleAction('match', 'a', { action: 'read' });
    expect(battle.expiresAt.getTime()).toBe(held);
  });
});

describe('reading a battle left open', () => {
  it('needs no transaction or write lock while nothing has to be settled', async () => {
    battle.status = 'active';
    battle.state.players[0].deck = [card];
    battle.state.turnUserId = 'a';
    const view = await battleAction('match', 'b', { action: 'read' });
    expect(view).toMatchObject({ id: 'match', status: 'active', turnUserId: 'a' });
    expect(view.expiresAt).toBe(battle.expiresAt.toISOString());
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('keeps a rival’s deck hidden while decks are being chosen', async () => {
    battle.status = 'deck_selection';
    battle.state.players[0].deck = [card];
    const rival = await battleAction('match', 'b', { action: 'read' });
    expect(rival.players[0]).toMatchObject({ deck: [], deckReady: true });
    const own = await battleAction('match', 'a', { action: 'read' });
    expect(own.players[0]?.deck).toHaveLength(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stays private', async () => {
    await expect(battleAction('match', 'stranger', { action: 'read' })).rejects.toThrow(
      'This battle is private.',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('group persistence and permissions', () => {
  it('charges only group creation, never joining', async () => {
    await createParty('a');
    // The groups made today, less those handed over by a leaving host.
    expect(tx.wikiParty.count).toHaveBeenCalledTimes(2);
    await partyAction('ABC234', 'b', { action: 'join' });
    expect(party.state.players).toHaveLength(2);
    expect(tx.wikiParty.count).toHaveBeenCalledTimes(2);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('checks host authority, minimum size, membership, and rarity', async () => {
    await expect(partyAction('ABC234', 'a', { action: 'start' })).rejects.toThrow('three players');
    await expect(
      partyAction('ABC234', 'b', { action: 'propose', cardId: 'b1' }),
    ).rejects.toMatchObject({ status: 403 });
    await partyAction('ABC234', 'b', { action: 'join' });
    await expect(partyAction('ABC234', 'b', { action: 'start' })).rejects.toMatchObject({
      status: 403,
    });
    tx.userCard.findMany.mockResolvedValueOnce([
      {
        id: 'b1',
        userId: 'b',
        inAuction: false,
        card: {
          ...card,
          displayTitle: 'Earth',
          wikiTitle: 'Earth',
          imageUrl: null,
          customImageUrl: null,
          rarity: 'COMMON',
          extract: '',
        },
      },
    ] as never);
    await expect(partyAction('ABC234', 'b', { action: 'propose', cardId: 'b1' })).rejects.toThrow(
      'Rare',
    );
  });
  it('lets another player start once the host has been gone for two minutes', async () => {
    party.state.players = ['a', 'b', 'c'].map((id) => ({ id, username: id, score: 0, card: null }));
    await partyAction('ABC234', 'a', { action: 'read' });
    expect(party.state.hostSeenAt).toBeGreaterThan(Date.now() - 5_000);
    expect((await partyAction('ABC234', 'b', { action: 'read' })).hostAway).toBe(false);
    await expect(partyAction('ABC234', 'b', { action: 'start' })).rejects.toThrow('Only the host');
    party.state.hostSeenAt = Date.now() - 3 * 60_000;
    expect((await partyAction('ABC234', 'b', { action: 'read' })).hostAway).toBe(true);
    // Allowed now: it only fails for want of cards in this empty catalog.
    await expect(partyAction('ABC234', 'b', { action: 'start' })).rejects.toThrow('No cards');
    expect((await partyAction('ABC234', 'a', { action: 'read' })).hostAway).toBe(false);
  });
  it('starts a group from cached trivia even when proposals carry no article text', async () => {
    party.state.players = ['a', 'b', 'c'].map((id) => ({
      id,
      username: id,
      score: 0,
      card: { ...card, id: `${id}-card`, copyId: `${id}1`, snippet: '' },
    }));
    await expect(partyAction('ABC234', 'a', { action: 'start' })).rejects.toThrow(
      'No cards available',
    );
    mockTrivia({
      'a-card': [cachedQuestion('a')],
      'b-card': [cachedQuestion('b')],
      'c-card': [cachedQuestion('c')],
    });
    await partyAction('ABC234', 'a', { action: 'start' });
    expect(party.state.phase).toBe('question');
    expect(party.state.questions.map((q) => q.quiz.id).sort()).toEqual([
      'trivia-a',
      'trivia-b',
      'trivia-c',
    ]);
  });
  it('fills the missing questions with random well-known cards', async () => {
    party.state.players = ['a', 'b', 'c'].map((id) => ({
      id,
      username: id,
      score: 0,
      card: { ...card, id: `${id}-card`, copyId: `${id}1`, snippet: '' },
    }));
    tx.packDrawCounter.findMany.mockResolvedValue([
      { rarity: 'LEGENDARY', nextSlot: 4000 },
      { rarity: 'ULTRA_RARE', nextSlot: 29000 },
    ] as never);
    tx.packDrawSlot.findMany.mockResolvedValue(
      Array.from({ length: 40 }, (_, n) => ({
        card: { ...card, id: `known-${n}`, displayTitle: `Known ${n}`, extract: '' },
      })) as never,
    );
    mockTrivia(
      Object.fromEntries(
        Array.from({ length: 40 }, (_, n) => [`known-${n}`, [cachedQuestion(`known-${n}`)]]),
      ),
    );
    await partyAction('ABC234', 'a', { action: 'start' });
    expect(party.state.questions).toHaveLength(12);
    expect(party.state.questions.every((q) => q.proposedBy === null)).toBe(true);
    const [args] = tx.packDrawSlot.findMany.mock.calls[0] as unknown as [
      { where: { OR: Array<{ rarity: string; slot: { in: number[] } }> } },
    ];
    expect(args.where.OR.map((part) => part.rarity)).toEqual(['LEGENDARY', 'ULTRA_RARE']);
    expect(args.where.OR[0]!.slot.in.every((slot) => slot >= 0 && slot < 4000)).toBe(true);
  });
  it('migrates hosting on lobby departure and releases the proposal', async () => {
    await partyAction('ABC234', 'b', { action: 'join' });
    await partyAction('ABC234', 'a', { action: 'leave' });
    expect(party.hostId).toBe('b');
    expect(party.state.players).toHaveLength(1);
  });
  it('rejects late answers and first-choice rewrites without minting group coins', async () => {
    party.state.phase = 'question';
    party.state.endsAt = Date.now() + 15000;
    party.state.questions = [{ card, proposedBy: 'a', quiz: built[0]! }];
    party.state.players.push({ id: 'b', username: 'b', card: null, score: 0 });
    await partyAction('ABC234', 'a', { action: 'answer', index: 0, answer: 1 });
    await partyAction('ABC234', 'a', { action: 'answer', index: 0, answer: 2 });
    expect(party.state.answers.a).toBe(1);
    party.state.endsAt = Date.now() - PARTY_GRACE_MS - 1;
    await expect(
      partyAction('ABC234', 'b', { action: 'answer', index: 0, answer: 2 }),
    ).rejects.toThrow('closed');
    await partyAction('ABC234', 'a', { action: 'read' });
    expect(party.state.phase).toBe('reveal');
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('shows the result as soon as everyone has answered, and takes the last answer twice', async () => {
    party.state.phase = 'question';
    party.state.endsAt = Date.now() + 15000;
    party.state.questions = [{ card, proposedBy: 'a', quiz: built[0]! }];
    party.state.players.push({ id: 'b', username: 'b', card: null, score: 0 });
    await partyAction('ABC234', 'a', { action: 'answer', index: 0, answer: 1 });
    expect(party.state.phase).toBe('question');
    await partyAction('ABC234', 'b', { action: 'answer', index: 0, answer: 2 });
    expect(party.state.phase).toBe('reveal');
    const scores = party.state.players.map((p) => p.score);
    await partyAction('ABC234', 'b', { action: 'answer', index: 0, answer: 3 });
    expect(party.state.answers.b).toBe(2);
    expect(party.state.players.map((p) => p.score)).toEqual(scores);
  });
  it('answers a second Start with the running group', async () => {
    party.state.phase = 'question';
    party.state.endsAt = Date.now() + 15000;
    party.state.questions = [{ card, proposedBy: 'a', quiz: built[0]! }];
    const view = await partyAction('ABC234', 'a', { action: 'start' });
    expect(view.phase).toBe('question');
    expect(party.state.questions).toHaveLength(1);
  });
  it('reads a live group without a transaction or write lock', async () => {
    await partyAction('ABC234', 'b', { action: 'read' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
