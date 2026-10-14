import { expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: {} }));
import { resolveShowcase } from './showcase';
it('preserves sensitive flags and owned printing variants without loading full article text', () => {
  const result = resolveShowcase({
    storedIds: [],
    slots: 5,
    themeId: 'default',
    themeIds: [],
    copies: [
      {
        id: 'copy',
        isFullArt: true,
        isShiny: true,
        card: {
          id: 'card',
          wikiTitle: 'Example article',
          displayTitle: 'Example',
          snippet: 'Short summary',
          pageviews: 1000,
          pageUrl: null,
          imageUrl: null,
          customImageUrl: null,
          rarity: 'RARE',
          atk: 100,
          def: 50,
          isSensitive: true,
        },
      },
    ],
  });
  expect(result.cards[0]).toMatchObject({
    id: 'card',
    userCardId: 'copy',
    snippet: 'Short summary',
    isSensitive: true,
    variant: { isFullArt: true, isShiny: true },
    pageUrl: 'https://en.wikipedia.org/wiki/Example%20article',
  });
  expect(result.cards[0]).not.toHaveProperty('extract');
});
