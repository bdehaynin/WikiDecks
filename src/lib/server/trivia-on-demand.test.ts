import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as TriviaModule from '@/lib/server/trivia';

vi.mock('server-only', () => ({}));
const after = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({ after }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    card: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    triviaQuestion: { count: vi.fn() },
  },
}));
vi.mock('@/lib/wikipedia', () => ({ getArticlePlainText: vi.fn() }));
vi.mock('@/lib/server/trivia', async (importOriginal) => ({
  ...(await importOriginal<typeof TriviaModule>()),
  createAnthropicTriviaClient: vi.fn(() => ({ generate: vi.fn(), check: vi.fn() })),
  generateTriviaForCard: vi.fn(),
  unseenTrivia: vi.fn(async () => new Map()),
}));

import { prisma } from '@/lib/prisma';
import { getArticlePlainText } from '@/lib/wikipedia';
import { generateTriviaForCard, unseenTrivia } from '@/lib/server/trivia';
import {
  claimCardsForTrivia,
  generateClaimedTrivia,
  requestTriviaFor,
  TRIVIA_PARKED_MS,
  TRIVIA_WAIT_MS,
  waitForTrivia,
} from '@/lib/server/trivia-on-demand';

const queryRaw = vi.mocked(prisma.$queryRaw);
const row = (id: string, rarity = 'LEGENDARY') => ({
  id,
  displayTitle: `Card ${id}`,
  wikiTitle: `Card_${id}`,
  rarity,
  extract: 'Lead.',
  snippet: '',
  categories: [],
});
const cards = (...rows: ReturnType<typeof row>[]) =>
  vi.mocked(prisma.card.findMany).mockResolvedValue(rows as never);
const body = (chars: number) => `Lead.\n== History ==\n${'x'.repeat(chars)}`;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(unseenTrivia).mockResolvedValue(new Map());
  vi.mocked(prisma.triviaQuestion.count).mockResolvedValue(0);
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
  vi.stubEnv('TRIVIA_ON_DEMAND_DAILY_CARDS', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('claimCardsForTrivia', () => {
  it('claims the cards that lack questions this player has not seen', async () => {
    cards(row('a'), row('b', 'COMMON'), row('c', 'COMMON'));
    vi.mocked(unseenTrivia).mockResolvedValue(
      new Map([
        ['a', 2],
        ['b', 1],
      ]),
    );
    queryRaw.mockResolvedValueOnce([{ started: 0n }] as never);
    queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'c' }] as never);
    const claims = await claimCardsForTrivia(['a', 'b', 'c', 'a', ''], { viewerId: 'player' });
    // A Legendary is asked five questions, a Common one.
    expect([...claims]).toEqual([
      ['a', 3],
      ['c', 1],
    ]);
    expect(unseenTrivia).toHaveBeenCalledWith(['a', 'b', 'c'], 'player');
    expect(queryRaw.mock.calls[1]!.slice(1)).toContainEqual(['a', 'c']);
    expect(prisma.card.updateMany).not.toHaveBeenCalled();
  });
  it('leaves the model alone when every card has enough', async () => {
    cards(row('a'));
    vi.mocked(unseenTrivia).mockResolvedValue(new Map([['a', 1]]));
    expect((await claimCardsForTrivia(['a'], { count: 1 })).size).toBe(0);
    expect((await claimCardsForTrivia([])).size).toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });
  it('stops at the daily budget and releases claims past it', async () => {
    cards(row('a'), row('b'), row('c'));
    vi.stubEnv('TRIVIA_ON_DEMAND_DAILY_CARDS', '5');
    queryRaw.mockResolvedValueOnce([{ started: 5n }] as never);
    expect((await claimCardsForTrivia(['a'])).size).toBe(0);
    expect(queryRaw).toHaveBeenCalledOnce();

    queryRaw.mockResolvedValueOnce([{ started: 4n }] as never);
    queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never);
    expect([...(await claimCardsForTrivia(['a', 'b', 'c'])).keys()]).toEqual(['a']);
    expect(prisma.card.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['b', 'c'] } },
      data: { triviaRequestedAt: null },
    });
  });
});

describe('generateClaimedTrivia', () => {
  const generated = (inserted: number) => ({
    status: 'generated' as const,
    inserted,
    rejected: [] as string[],
  });

  it('writes what is lacking plus a spare, on top of what is stored, then releases the claim', async () => {
    cards(row('a'));
    vi.mocked(getArticlePlainText).mockResolvedValue(body(12_000));
    vi.mocked(prisma.triviaQuestion.count).mockResolvedValue(10);
    vi.mocked(generateTriviaForCard).mockResolvedValue(generated(4));
    await generateClaimedTrivia(new Map([['a', 3]]), { generate: vi.fn(), check: vi.fn() });
    expect(vi.mocked(generateTriviaForCard).mock.calls[0]![0].perCard).toBe(14);
    expect(prisma.card.update).toHaveBeenCalledWith({
      where: { id: 'a' },
      data: { triviaRequestedAt: null },
    });
  });
  it('asks no more of a short article than it can give', async () => {
    cards(row('a'));
    vi.mocked(getArticlePlainText).mockResolvedValue(body(700));
    vi.mocked(prisma.triviaQuestion.count).mockResolvedValue(3);
    vi.mocked(generateTriviaForCard).mockResolvedValue(generated(1));
    await generateClaimedTrivia(new Map([['a', 3]]), { generate: vi.fn(), check: vi.fn() });
    expect(vi.mocked(generateTriviaForCard).mock.calls[0]![0].perCard).toBe(4);
  });
  it('parks what cannot be written, and keeps the claim of a failed run', async () => {
    cards(...['empty', 'refused', 'timeout', 'rejected', 'offline'].map((id) => row(id)));
    vi.mocked(getArticlePlainText).mockImplementation(async (title) => {
      if (title === 'Card_offline') throw new Error('Wikipedia is down');
      return body(3_000);
    });
    vi.mocked(generateTriviaForCard).mockImplementation(async ({ card }) => {
      if (card.id === 'empty') return { status: 'no_source' };
      if (card.id === 'refused') return { status: 'error', error: 'refusal', invalidOutput: true };
      if (card.id === 'timeout') return { status: 'error', error: 'API timeout' };
      return generated(0);
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = Date.now();
    const claims = ['empty', 'refused', 'timeout', 'rejected', 'offline'].map(
      (id): [string, number] => [id, 1],
    );
    await generateClaimedTrivia(new Map(claims), { generate: vi.fn(), check: vi.fn() });
    const updates = vi.mocked(prisma.card.update).mock.calls.map(([args]) => args);
    expect(updates.map((args) => args.where.id).sort()).toEqual(['empty', 'refused']);
    for (const { data } of updates) {
      expect((data.triviaRequestedAt as Date).getTime()).toBeGreaterThanOrEqual(
        before + TRIVIA_PARKED_MS,
      );
    }
    errors.mockRestore();
  });
});

describe('waitForTrivia', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    cards(row('a'));
  });
  afterEach(() => vi.useRealTimers());
  const claimedAt = (triviaRequestedAt: Date | null) =>
    vi.mocked(prisma.card.findUnique).mockResolvedValue({ triviaRequestedAt } as never);
  const waited = async () => {
    const start = Date.now();
    const done = waitForTrivia('a', 'player').then(() => Date.now() - start);
    await vi.runAllTimersAsync();
    return done;
  };

  it('returns at once when nobody is writing', async () => {
    claimedAt(null);
    expect(await waited()).toBe(0);
    claimedAt(new Date(Date.now() + TRIVIA_PARKED_MS));
    expect(await waited()).toBe(0);
  });
  it('waits until the questions are in, but not for ever', async () => {
    claimedAt(new Date());
    vi.mocked(unseenTrivia)
      .mockResolvedValueOnce(new Map())
      .mockResolvedValueOnce(new Map([['a', 5]]));
    const short = await waited();
    expect(short).toBeGreaterThan(0);
    expect(short).toBeLessThan(2_000);
    claimedAt(new Date());
    expect(await waited()).toBeLessThan(TRIVIA_WAIT_MS + 1_000);
  });
});

describe('requestTriviaFor', () => {
  it('runs after the response: claims, then generates the claimed cards', async () => {
    cards(row('a'));
    queryRaw.mockResolvedValueOnce([{ started: 0n }] as never);
    queryRaw.mockResolvedValueOnce([{ id: 'a' }] as never);
    vi.mocked(getArticlePlainText).mockResolvedValue(body(3_000));
    vi.mocked(generateTriviaForCard).mockResolvedValue({
      status: 'generated',
      inserted: 6,
      rejected: [],
    });
    requestTriviaFor(['a', 'b'], { viewerId: 'player' });
    expect(after).toHaveBeenCalledOnce();
    expect(generateTriviaForCard).not.toHaveBeenCalled();
    await (after.mock.calls[0]![0] as () => Promise<void>)();
    expect(generateTriviaForCard).toHaveBeenCalledOnce();
  });
  it('does nothing without an API key or cards, and never throws outside a request', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    requestTriviaFor(['a']);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
    requestTriviaFor([]);
    expect(after).not.toHaveBeenCalled();
    after.mockImplementationOnce(() => {
      throw new Error('`after` was called outside a request scope');
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => requestTriviaFor(['a'])).not.toThrow();
    errors.mockRestore();
  });
});
