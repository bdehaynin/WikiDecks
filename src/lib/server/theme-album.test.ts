import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  findClaim: vi.fn(),
  findClaims: vi.fn(),
  createClaim: vi.fn(),
  findUser: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: mocks.query,
    categoryRewardClaim: { findUnique: mocks.findClaim, create: mocks.createClaim },
    user: { findUnique: mocks.findUser, update: mocks.updateUser },
  };
  return {
    prisma: {
      ...tx,
      categoryRewardClaim: { ...tx.categoryRewardClaim, findMany: mocks.findClaims },
      $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    },
  };
});

import { ROTATING_THEMES, SEASONAL_HORROR_THEME, themeAlbumTitle } from '@/lib/packs/rotation';
import { claimedThemeAlbumSteps, claimThemeAlbumStep } from './theme-album';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findClaim.mockResolvedValue(null);
  mocks.findUser.mockResolvedValue({ profileTitle: null, unlockedProfileTitles: ['Bookworm'] });
  mocks.updateUser.mockResolvedValue({ coins: 1_400 });
});

describe('theme album claims', () => {
  it('gives every theme a title for its last step', () => {
    for (const theme of [...ROTATING_THEMES, SEASONAL_HORROR_THEME]) {
      expect(themeAlbumTitle(theme.slug)).toBeTruthy();
    }
  });

  it('refuses a step the player has not reached', async () => {
    mocks.query.mockResolvedValue([{ owned: 9 }]);
    expect(await claimThemeAlbumStep('me', 'volcanoes', 10)).toEqual({
      kind: 'not_enough',
      owned: 9,
      needed: 10,
    });
    expect(mocks.createClaim).not.toHaveBeenCalled();
  });

  it('refuses an unknown theme or step', async () => {
    expect(await claimThemeAlbumStep('me', 'pirates', 10)).toEqual({ kind: 'not_found' });
    expect(await claimThemeAlbumStep('me', 'volcanoes', 11)).toEqual({ kind: 'not_found' });
  });

  it('pays a step once', async () => {
    mocks.query.mockResolvedValue([{ owned: 12 }]);
    mocks.findClaim.mockResolvedValue({ id: 'c1' });
    expect(await claimThemeAlbumStep('me', 'volcanoes', 10)).toEqual({ kind: 'already_claimed' });
  });

  it('locks the player before reading the titles it writes back', async () => {
    mocks.query.mockResolvedValue([{ owned: 64 }]);
    await claimThemeAlbumStep('me', 'volcanoes', 50);
    const lock = mocks.query.mock.calls.findIndex(([sql]) => String(sql).includes('FOR NO KEY'));
    expect(lock).toBe(1);
    expect(mocks.query.mock.invocationCallOrder[lock]!).toBeLessThan(
      mocks.findUser.mock.invocationCallOrder[0]!,
    );
  });

  it('pays the last step with coins and the theme title', async () => {
    mocks.query.mockResolvedValue([{ owned: 64 }]);
    const result = await claimThemeAlbumStep('me', 'volcanoes', 50);
    expect(result).toEqual({ kind: 'ok', reward: 400, coins: 1_400, title: 'Volcanologist' });
    expect(mocks.createClaim).toHaveBeenCalledWith({
      data: { userId: 'me', category: 'theme-album:volcanoes:50', reward: 400 },
    });
    expect(mocks.updateUser.mock.calls[0]![0].data).toEqual({
      coins: { increment: 400 },
      coinReason: expect.stringMatching(/^theme_album:/),
      profileTitle: 'Volcanologist',
      unlockedProfileTitles: ['Bookworm', 'Volcanologist'],
    });
  });

  it('pays an early step with coins only', async () => {
    mocks.query.mockResolvedValue([{ owned: 12 }]);
    await claimThemeAlbumStep('me', 'volcanoes', 10);
    expect(mocks.updateUser.mock.calls[0]![0].data).toEqual({
      coins: { increment: 50 },
      coinReason: expect.stringMatching(/^theme_album:/),
    });
  });

  it('lists the steps already claimed, for several themes at once', async () => {
    mocks.findClaims.mockResolvedValue([
      { category: 'theme-album:volcanoes:25' },
      { category: 'theme-album:volcanoes:10' },
      { category: 'theme-album:horror:50' },
    ]);
    const claimed = await claimedThemeAlbumSteps('me', ['volcanoes', 'horror', 'chess']);
    expect(claimed.get('volcanoes')).toEqual([10, 25]);
    expect(claimed.get('horror')).toEqual([50]);
    expect(claimed.get('chess')).toEqual([]);
    // One read for every theme on sale, by exact key.
    expect(mocks.findClaims).toHaveBeenCalledTimes(1);
  });
});
