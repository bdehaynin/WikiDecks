/**
 * app/api/battles/questions/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for QCM previews: auth, validation and public-only output
 * (answer keys never leave the server).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ prisma: { card: { findUnique: vi.fn() } } }));
// Deterministic 3-question key (the route only forwards it publicly).
vi.mock('@/lib/server/battles', () => ({
  getCachedQuiz: vi.fn(() => [
    { id: 'q-1', prompt: 'Q1?', options: ['a', 'b', 'c', 'd'], answerIndex: 0 },
    { id: 'q-2', prompt: 'Q2?', options: ['a', 'b', 'c', 'd'], answerIndex: 1 },
    { id: 'q-3', prompt: 'Q3?', options: ['a', 'b', 'c', 'd'], answerIndex: 2 },
  ]),
}));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedCard = vi.mocked(prisma.card.findUnique);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('GET /api/battles/questions', () => {
  it('requires sign-in and a cardId', async () => {
    expect((await GET(new Request('http://localhost/api/battles/questions'))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await GET(new Request('http://localhost/api/battles/questions'))).status).toBe(400);
  });

  it('returns public questions sized by rarity, without keys', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCard.mockResolvedValue({
      id: 'card-1',
      displayTitle: 'Ada Lovelace',
      atk: 80,
      def: 127,
      pageviews: 12400,
      snippet: 'English mathematician and writer',
      categories: ['Computer scientists'],
      rarity: 'RARE',
    } as never);
    const res = await GET(new Request('http://localhost/api/battles/questions?cardId=card-1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      questionCount: number;
      questions: Array<{ id: string; prompt: string; options: string[] }>;
    };
    // Rare asks 3, four options each, no answer keys anywhere.
    expect(body.questionCount).toBe(3);
    expect(body.questions).toHaveLength(3);
    for (const question of body.questions) {
      expect(question.options).toHaveLength(4);
      expect('answerIndex' in question).toBe(false);
    }
    expect(JSON.stringify(body)).not.toContain('answerIndex');
  });

  it('404s unknown cards', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedCard.mockResolvedValue(null);
    expect(
      (await GET(new Request('http://localhost/api/battles/questions?cardId=nope'))).status,
    ).toBe(404);
  });
});
