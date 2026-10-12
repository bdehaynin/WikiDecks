/**
 * app/api/cards/discover/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for on-demand minting: auth, title validation and the
 * resolver-outcome mapping (201 on mint, 200 on repeat, 404/422 on
 * unusable titles).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { getOrCreateWikiCard } from '@/lib/server/wiki-card-resolver';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/wiki-card-resolver', () => ({ getOrCreateWikiCard: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedResolve = vi.mocked(getOrCreateWikiCard);

const CARD = {
  id: 'card-9',
  wikiTitle: 'Ada Lovelace',
  displayTitle: 'Ada Lovelace',
  snippet: 'English mathematician and writer.',
  extract: 'Ada Lovelace was an English mathematician.',
  imageUrl: 'https://example.com/ada.jpg',
  pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
  rarity: 'RARE' as const,
  rarityLabel: 'Rare',
  raritySlug: 'rare',
  atk: 80,
  def: 127,
  power: 232,
  pageviews: 12400,
  categories: [],
  isSensitive: false,
};

function post(body: unknown): Request {
  return new Request('http://localhost/api/cards/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('POST /api/cards/discover', () => {
  it('requires sign-in and a title', async () => {
    expect((await POST(post({ title: 'Ada Lovelace' }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ title: '   ' }))).status).toBe(400);
    expect(mockedResolve).not.toHaveBeenCalled();
  });

  it('201s freshly minted cards, 200s repeats', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedResolve.mockResolvedValue({ kind: 'ok', card: CARD, created: true });
    const minted = await POST(post({ title: 'Ada Lovelace' }));
    expect(minted.status).toBe(201);
    expect(await minted.json()).toEqual({ card: CARD, created: true });

    mockedResolve.mockResolvedValue({ kind: 'ok', card: CARD, created: false });
    const repeat = await POST(post({ title: 'ada_lovelace' }));
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual({ card: CARD, created: false });
  });

  it('404s missing articles and 422s unplayable ones', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedResolve.mockResolvedValue({ kind: 'not_found', title: 'Nope' });
    expect((await POST(post({ title: 'Nope' }))).status).toBe(404);
    mockedResolve.mockResolvedValue({
      kind: 'ineligible',
      title: 'Mercury',
      reason: 'disambiguation',
    });
    const res = await POST(post({ title: 'Mercury' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(
      expect.objectContaining({ code: 'INELIGIBLE_ARTICLE', reason: 'disambiguation' }),
    );
  });
});
