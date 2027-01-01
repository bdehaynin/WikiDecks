import { afterEach, expect, it, vi } from 'vitest';

import { getCardSummary, getOwnedCardCount, getWishlistStatus } from './api-client';

afterEach(() => vi.unstubAllGlobals());

it("asks for a card's window once, and only for what that answer left out", async () => {
  const server = vi.fn(async (url: string) => {
    if (url.startsWith('/api/cards/window'))
      return Response.json({
        owned: { count: 2 },
        wish: { cardId: 'a', wished: true, notify: true },
      });
    if (url.startsWith('/api/cards/summary')) return Response.json({ id: 'a', extract: 'Text.' });
    return Response.json({ count: 9 });
  });
  vi.stubGlobal('fetch', server);
  const [owned, wish, text] = await Promise.all([
    getOwnedCardCount('a'),
    getWishlistStatus('a'),
    getCardSummary('a'),
  ]);
  expect([owned.count, wish.wished, text.extract]).toEqual([2, true, 'Text.']);
  expect(server.mock.calls.map(([url]) => url)).toEqual([
    '/api/cards/window?id=a',
    '/api/cards/summary?id=a',
  ]);
  // Asked alone, a part has its own route: the others are not read for nothing.
  server.mockClear();
  expect((await getOwnedCardCount('a')).count).toBe(9);
  expect(server.mock.calls.map(([url]) => url)).toEqual(['/api/cards/owned-count?id=a']);
});
