/**
 * app/api/cards/discover/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for Wikipedia discovery: suggestion validation, mint auth
 * and outcome mapping (cached 200, created 201, unknown 404, uncardable
 * 422). The resolver is mocked — hit/miss orchestration is pinned in
 * `lib/wiki-resolve.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { getOrCreateWikiCard } from '@/lib/server/wiki-card-resolver';
import { GET, POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/wiki-card-resolver', () => ({ getOrCreateWikiCard: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedResolve = vi.mocked(getOrCreateWikiCard);

const CARD = {
  id: 'card-1',
  wikiTitle: 'Ada Lovelace',
  displayTitle: 'Ada Lovelace',
  snippet: 'Mathematician',
  imageUrl: null,
  pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
  rarity: 'RARE',
  rarityLabel: 'Rare',
  raritySlug: 'rare',
  atk: 80,
  def: 127,
  power: 232,
  pageviews: 12400,
  categories: [],
  isSensitive: false,
};

function get(url: string): Request {
  return new Request(`http://localhost/api/cards/discover${url}`);
}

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
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GET /api/cards/discover', () => {
  it('requires a real query', async () => {
    expect((await GET(get(''))).status).toBe(400);
    expect((await GET(get('?q=a'))).status).toBe(400);
  });

  it('proxies opensearch suggestions', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(['ada', ['Ada Lovelace'], ['Mathematician'], ['https://url']]),
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await GET(get('?q=ada'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      query: 'ada',
      suggestions: [{ title: 'Ada Lovelace', description: 'Mathematician', url: 'https://url' }],
    });
  });

  it('degrades upstream failures to an empty list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, json: () => Promise.resolve(null) }),
    );
    const res = await GET(get('?q=ada'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ query: 'ada', suggestions: [] });
  });
});

describe('POST /api/cards/discover', () => {
  it('requires sign-in and a title', async () => {
    expect((await POST(post({ title: 'Ada' }))).status).toBe(401);
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
    expect(mockedResolve).not.toHaveBeenCalled();
  });

  it('returns cached cards at 200 and fresh mints at 201', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedResolve.mockResolvedValue({ kind: 'cached', card: CARD });
    const hit = await POST(post({ title: 'Ada Lovelace' }));
    expect(hit.status).toBe(200);
    expect(await hit.json()).toEqual({ card: CARD, fresh: false });

    mockedResolve.mockResolvedValue({ kind: 'created', card: CARD });
    const miss = await POST(post({ title: 'Ada Lovelace' }));
    expect(miss.status).toBe(201);
    expect(await miss.json()).toEqual({ card: CARD, fresh: true });
  });

  it('maps unknown titles to 404 and uncardable ones to 422', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedResolve.mockResolvedValue({ kind: 'not_found', title: 'Nope' });
    expect((await POST(post({ title: 'Nope' }))).status).toBe(404);
    mockedResolve.mockResolvedValue({
      kind: 'ineligible',
      title: 'List',
      reason: 'disambiguation',
    });
    const res = await POST(post({ title: 'List' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual(
      expect.objectContaining({ error: expect.stringContaining('disambiguation') }),
    );
  });
});
