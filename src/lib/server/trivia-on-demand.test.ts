import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as TriviaModule from '@/lib/server/trivia';

vi.mock('server-only', () => ({}));
const after = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({ after }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    card: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    triviaQuestion: { count: vi.fn() },
  },
}));
vi.mock('@/lib/wikipedia', () => ({ getArticlePlainText: vi.fn() }));
vi.mock('@/lib/server/trivia', async (importOriginal) => ({
  ...(await importOriginal<typeof TriviaModule>()),
  createAnthropicTriviaClient: vi.fn(() => ({ generate: vi.fn() })),
  generateTriviaForCard: vi.fn(),
}));

import { prisma } from '@/lib/prisma';
import { getArticlePlainText } from '@/lib/wikipedia';
import { generateTriviaForCard } from '@/lib/server/trivia';
import {
  claimCardsForTrivia,
  generateClaimedTrivia,
  requestTriviaFor,
  TRIVIA_NO_SOURCE_RETRY_MS,
  TRIVIA_SHORT_RETRY_MS,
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
const body = (chars: number) => `Lead.\n== History ==\n${'x'.repeat(chars)}`;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
  vi.stubEnv('TRIVIA_ON_DEMAND_DAILY_CARDS', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('claimCardsForTrivia', () => {
  it('claims unclaimed cards below their rarity pool in one update, deduplicating ids', async () => {
    queryRaw.mockResolvedValueOnce([{ started: 0n }] as never);
    queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }] as never);
    expect(await claimCardsForTrivia(['a', 'b', 'a', ''])).toEqual(['a', 'b']);
    const update = queryRaw.mock.calls[1]!;
    expect(update.join(' ')).toContain('< p.pool');
    const values = update.slice(1);
    expect(values).toContainEqual(['a', 'b']);
    // Each rarity is paired with its pool size (5 for Common, 20 for Legendary).
    const rarities = values.find((v) => Array.isArray(v) && v.includes('LEGENDARY')) as string[];
    const pools = values[values.indexOf(rarities) + 1] as number[];
    expect(pools[rarities.indexOf('COMMON')]).toBe(5);
    expect(pools[rarities.indexOf('LEGENDARY')]).toBe(20);
    expect(prisma.card.updateMany).not.toHaveBeenCalled();
  });
  it('stops at the daily budget and releases claims past it', async () => {
    vi.stubEnv('TRIVIA_ON_DEMAND_DAILY_CARDS', '5');
    queryRaw.mockResolvedValueOnce([{ started: 5n }] as never);
    expect(await claimCardsForTrivia(['a'])).toEqual([]);
    expect(queryRaw).toHaveBeenCalledOnce();
    // Cards written for today count even once their claim has moved on.
    expect(queryRaw.mock.calls[0]!.join(' ')).toContain('"createdAt" >');

    queryRaw.mockResolvedValueOnce([{ started: 4n }] as never);
    queryRaw.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never);
    expect(await claimCardsForTrivia(['a', 'b', 'c'])).toEqual(['a']);
    expect(prisma.card.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['b', 'c'] } },
      data: { triviaRequestedAt: null },
    });
  });
  it('does no database work for an empty deck', async () => {
    expect(await claimCardsForTrivia([])).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('generateClaimedTrivia', () => {
  it("writes each card's rarity pool from its article body", async () => {
    vi.mocked(prisma.card.findMany).mockResolvedValue([row('a'), row('b', 'COMMON')] as never);
    vi.mocked(getArticlePlainText).mockResolvedValue(body(12_000));
    vi.mocked(generateTriviaForCard).mockResolvedValue({
      status: 'generated',
      inserted: 1,
      rejected: [],
    });
    vi.mocked(prisma.triviaQuestion.count).mockResolvedValue(20);
    const outcomes = await generateClaimedTrivia(['a', 'b'], { generate: vi.fn() });
    expect(outcomes.get('a')).toMatchObject({ status: 'generated' });
    const asked = vi
      .mocked(generateTriviaForCard)
      .mock.calls.map(([options]) => [options.card.id, options.perCard]);
    expect(asked).toEqual(
      expect.arrayContaining([
        ['a', 20],
        ['b', 5],
      ]),
    );
  });
  it('parks a card with no article body and survives failures', async () => {
    vi.mocked(prisma.card.findMany).mockResolvedValue([row('a'), row('b'), row('c')] as never);
    vi.mocked(getArticlePlainText).mockImplementation(async (title) => {
      if (title === 'Card_c') throw new Error('Wikipedia is down');
      return title === 'Card_a' ? 'Only a lead.' : body(3_000);
    });
    vi.mocked(generateTriviaForCard).mockImplementation(async ({ card }) =>
      card.id === 'a' ? { status: 'no_source' } : { status: 'error', error: 'API timeout' },
    );
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = Date.now();
    const outcomes = await generateClaimedTrivia(['a', 'b', 'c'], { generate: vi.fn() });
    expect(outcomes.get('b')).toEqual({ status: 'error', error: 'API timeout' });
    expect(outcomes.has('c')).toBe(false);
    const parked = vi.mocked(prisma.card.update).mock.calls[0]![0];
    expect(parked.where).toEqual({ id: 'a' });
    expect((parked.data.triviaRequestedAt as Date).getTime()).toBeGreaterThanOrEqual(
      before + TRIVIA_NO_SOURCE_RETRY_MS,
    );
    // Failed cards keep their claim, so the next duel retries them later.
    expect(prisma.card.update).toHaveBeenCalledOnce();
    expect(errors).toHaveBeenCalledTimes(2);
    errors.mockRestore();
  });
  it('parks a card the model answers unusably instead of retrying it in 15 minutes', async () => {
    vi.mocked(prisma.card.findMany).mockResolvedValue([row('a')] as never);
    vi.mocked(getArticlePlainText).mockResolvedValue(body(3_000));
    vi.mocked(generateTriviaForCard).mockResolvedValue({
      status: 'error',
      error: 'Model stopped early (refusal)',
      invalidOutput: true,
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = Date.now();
    await generateClaimedTrivia(['a'], { generate: vi.fn() });
    const parked = vi.mocked(prisma.card.update).mock.calls[0]![0];
    expect(parked.where).toEqual({ id: 'a' });
    const wait = (parked.data.triviaRequestedAt as Date).getTime() - before;
    expect(wait).toBeGreaterThanOrEqual(TRIVIA_SHORT_RETRY_MS);
    expect(wait).toBeLessThan(TRIVIA_NO_SOURCE_RETRY_MS);
    errors.mockRestore();
  });
  it('spaces the next top-up by how full the pool ended', async () => {
    vi.mocked(prisma.card.findMany).mockResolvedValue([
      row('full'),
      row('short'),
      row('done'),
    ] as never);
    vi.mocked(getArticlePlainText).mockResolvedValue(body(12_000));
    vi.mocked(generateTriviaForCard).mockImplementation(async ({ card }) =>
      card.id === 'done'
        ? { status: 'skipped', existing: 20, target: 20 }
        : { status: 'generated', inserted: 4, rejected: ['too long'] },
    );
    vi.mocked(prisma.triviaQuestion.count).mockImplementation((async (args: {
      where: { cardId: string };
    }) => (args.where.cardId === 'full' ? 20 : 17)) as never);
    const before = Date.now();
    await generateClaimedTrivia(['full', 'short', 'done'], { generate: vi.fn() });
    const waits = new Map(
      vi
        .mocked(prisma.card.update)
        .mock.calls.map(([args]) => [
          args.where.id,
          (args.data.triviaRequestedAt as Date).getTime() - before,
        ]),
    );
    expect(waits.get('full')).toBeGreaterThanOrEqual(TRIVIA_NO_SOURCE_RETRY_MS);
    expect(waits.get('done')).toBeGreaterThanOrEqual(TRIVIA_NO_SOURCE_RETRY_MS);
    expect(waits.get('short')).toBeGreaterThanOrEqual(TRIVIA_SHORT_RETRY_MS);
    expect(waits.get('short')).toBeLessThan(TRIVIA_NO_SOURCE_RETRY_MS);
  });
});

describe('requestTriviaFor', () => {
  it('runs after the response: claims, then generates the claimed cards', async () => {
    queryRaw.mockResolvedValueOnce([{ started: 0n }] as never);
    queryRaw.mockResolvedValueOnce([{ id: 'a' }] as never);
    vi.mocked(prisma.card.findMany).mockResolvedValue([row('a')] as never);
    vi.mocked(getArticlePlainText).mockResolvedValue(body(3_000));
    vi.mocked(generateTriviaForCard).mockResolvedValue({
      status: 'generated',
      inserted: 8,
      rejected: [],
    });
    vi.mocked(prisma.triviaQuestion.count).mockResolvedValue(8);
    requestTriviaFor(['a', 'b']);
    expect(after).toHaveBeenCalledOnce();
    expect(generateTriviaForCard).not.toHaveBeenCalled();
    await (after.mock.calls[0]![0] as () => Promise<void>)();
    expect(prisma.card.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['a'] } } }),
    );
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
