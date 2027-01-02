import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ownedCopies: vi.fn(),
  pulledCards: vi.fn(),
  transaction: vi.fn(),
  draw: vi.fn(),
  played: vi.fn(),
  debited: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    $transaction: mocks.transaction,
    user: { findUnique: async () => ({ coins: 1000 }) },
    userCard: { findMany: mocks.ownedCopies },
    card: { findMany: mocks.pulledCards },
  },
}));
vi.mock('./note-played', () => ({ notePlayed: mocks.played }));
vi.mock('./rotating-themes', () => ({
  drawRotatingThemeCards: mocks.draw,
  hasOpenedTheme: async () => true,
  rotatingThemeCounts: async () => ({
    COMMON: 500,
    PC: 500,
    RARE: 500,
    SUPER_RARE: 500,
    ULTRA_RARE: 500,
    LEGENDARY: 500,
  }),
  superRarePityDue: async () => false,
}));

import { ROTATING_THEMES } from '@/lib/packs/rotation';
import type { ThemedPack } from '@/lib/packs/themed';
import { openRotatingPack } from './rotating-pack-opening';

const theme = ROTATING_THEMES[0]!;
const pack = {
  slug: theme.slug,
  name: theme.name,
  cost: 200,
  cardCount: 5,
} as unknown as ThemedPack;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.draw.mockImplementation(async (_slug: string, tiers: readonly string[]) =>
    tiers.map((rarity, index) => ({
      id: `card-${index}`,
      wikiTitle: `Card ${index}`,
      displayTitle: `Card ${index}`,
      snippet: '',
      isSensitive: false,
      imageUrl: null,
      customImageUrl: null,
      pageUrl: null,
      rarity,
      atk: 40,
      def: 35,
      pageviews: 1000,
      categories: [],
    })),
  );
  mocks.debited.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation(async (operation: (tx: unknown) => unknown) =>
    operation({
      $queryRaw: async () => [],
      user: {
        updateMany: mocks.debited,
        findUnique: async () => ({ coins: 800 }),
      },
      card: { updateMany: async () => ({ count: 5 }) },
      userCard: { createMany: async () => ({ count: 5 }) },
      packPurchase: {
        count: async () => 1,
        create: async () => ({ id: 'purchase', createdAt: new Date('2026-12-23T00:00:00Z') }),
      },
    }),
  );
});

describe('openRotatingPack', () => {
  it('marks new cards and world firsts, looked up before the purchase', async () => {
    mocks.ownedCopies.mockResolvedValue([{ cardId: 'card-0' }]);
    mocks.pulledCards.mockResolvedValue([{ id: 'card-0' }, { id: 'card-1' }]);

    const response = await openRotatingPack('player', pack, null);
    const body = (await response.json()) as {
      slots: { card: { id: string; newToCollection?: boolean; worldFirst?: boolean } }[];
    };

    expect(response.status).toBe(201);
    const marks = Object.fromEntries(
      body.slots.map(({ card }) => [card.id, [card.newToCollection, card.worldFirst]]),
    );
    expect(marks).toEqual({
      'card-0': [undefined, undefined],
      'card-1': [true, undefined],
      'card-2': [true, true],
      'card-3': [true, true],
      'card-4': [true, true],
    });
    expect(mocks.pulledCards.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.transaction.mock.invocationCallOrder[0]!,
    );
  });

  it('counts as having played once the pack is paid for, and not before', async () => {
    mocks.ownedCopies.mockResolvedValue([]);
    mocks.pulledCards.mockResolvedValue([]);

    mocks.debited.mockResolvedValue({ count: 0 });
    expect((await openRotatingPack('player', pack, null)).status).toBe(402);
    expect(mocks.played).not.toHaveBeenCalled();

    mocks.debited.mockResolvedValue({ count: 1 });
    expect((await openRotatingPack('player', pack, null)).status).toBe(201);
    expect(mocks.played).toHaveBeenCalledExactlyOnceWith('player');
  });
});
