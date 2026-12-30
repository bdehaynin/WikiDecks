import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { saveCustomization } from './profile-customization';

vi.mock('server-only', () => ({}));
vi.mock('./achievements', () => ({ getAchievementProgress: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn(), update: vi.fn() },
    userAchievement: { findMany: vi.fn() },
    userCard: { findFirst: vi.fn() },
    card: { count: vi.fn() },
  },
}));

const plain = { cover: null, title: null, badges: [], frame: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    coverCardId: 'old-cover',
    profileTitle: 'Moonshot Pioneer',
    unlockedProfileTitles: ['Moonshot Pioneer', 'Coral Naturalist'],
  } as never);
  vi.mocked(prisma.userAchievement.findMany).mockResolvedValue([
    { achievement: { code: 'WINS_25' } },
  ] as never);
  vi.mocked(prisma.userCard.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.card.count).mockResolvedValue(0);
});

describe('saveCustomization', () => {
  it.each([
    [{ ...plain, title: 'Cipher Savant' }, 'not_earned'],
    [{ ...plain, frame: 'FORTY_LEGENDARY' }, 'not_earned'],
    [{ ...plain, badges: ['TRADES_1'] }, 'not_earned'],
    [{ ...plain, badges: ['WORLD_FIRST'] }, 'not_earned'],
    [{ ...plain, cover: { cardId: 'not-mine', focalY: 50 } }, 'cover_not_owned'],
  ])('refuses %j', async (input, reason) => {
    expect(await saveCustomization('u-1', input)).toBe(reason);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('saves earned choices', async () => {
    vi.mocked(prisma.userCard.findFirst).mockResolvedValue({ id: 'copy' } as never);
    const input = {
      cover: { cardId: 'mine', focalY: 30 },
      title: 'Coral Naturalist',
      badges: ['WINS_25'],
      frame: 'WINS_25',
    };
    expect(await saveCustomization('u-1', input)).toBe('ok');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u-1' },
      data: {
        coverCardId: 'mine',
        coverFocalY: 30,
        profileTitle: 'Coral Naturalist',
        pinnedBadges: ['WINS_25'],
        avatarFrame: 'WINS_25',
      },
    });
  });

  it('keeps a cover whose card was traded away since', async () => {
    const input = { ...plain, cover: { cardId: 'old-cover', focalY: 80 } };
    expect(await saveCustomization('u-1', input)).toBe('ok');
  });

  it('lets a player of the beta pin its badge, and nobody else', async () => {
    const input = { ...plain, badges: ['BETA_TESTER'] };
    expect(await saveCustomization('u-1', input)).toBe('not_earned');

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      coverCardId: null,
      profileTitle: null,
      unlockedProfileTitles: [],
      createdAt: new Date(),
      packsOpened: 3,
      isBot: false,
      isHouse: false,
    } as never);
    expect(await saveCustomization('u-1', input)).toBe('ok');
  });

  it('remembers a hidden title, but lets the first title earned show by itself', async () => {
    await saveCustomization('u-1', plain);
    expect(vi.mocked(prisma.user.update).mock.lastCall?.[0].data.profileTitle).toBe('');

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      coverCardId: null,
      profileTitle: null,
      unlockedProfileTitles: [],
    } as never);
    await saveCustomization('u-1', plain);
    expect(vi.mocked(prisma.user.update).mock.lastCall?.[0].data.profileTitle).toBeNull();
  });
});
