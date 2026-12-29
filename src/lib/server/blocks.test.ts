import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { blockBetween, blockPlayer } from './blocks';
import { contactAllowed } from './social';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => {
  const client = {
    $executeRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    userBlock: { findMany: vi.fn(), createMany: vi.fn() },
    friendship: { findFirst: vi.fn(), deleteMany: vi.fn() },
    trade: { updateMany: vi.fn() },
    guildInvitation: { deleteMany: vi.fn() },
    directMessage: { findFirst: vi.fn(), updateMany: vi.fn() },
    wikiBattle: { updateMany: vi.fn() },
  };
  return {
    prisma: {
      ...client,
      $transaction: vi.fn((run: (tx: typeof client) => unknown) => run(client)),
    },
  };
});

const blocks = vi.mocked(prisma.userBlock.findMany);
const player = {
  isBot: false,
  isHouse: false,
  allowStrangerMessages: true,
  allowStrangerChallenges: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  blocks.mockResolvedValue([]);
  vi.mocked(prisma.user.findUnique).mockResolvedValue(player as never);
});

describe('blocking a player', () => {
  it('knows which side made the block', async () => {
    expect(await blockBetween('me', 'them')).toBeNull();
    blocks.mockResolvedValue([{ blockerId: 'them' }] as never);
    expect(await blockBetween('me', 'them')).toBe('theirs');
    blocks.mockResolvedValue([{ blockerId: 'them' }, { blockerId: 'me' }] as never);
    expect(await blockBetween('me', 'them')).toBe('mine');
  });

  it('stops messages and challenges both ways, even between friends', async () => {
    vi.mocked(prisma.friendship.findFirst).mockResolvedValue({ id: 'f' } as never);
    expect((await contactAllowed('me', 'them', 'message')).ok).toBe(true);
    blocks.mockResolvedValue([{ blockerId: 'them' }] as never);
    for (const kind of ['message', 'challenge'] as const) {
      const answer = await contactAllowed('me', 'them', kind);
      expect(answer).toMatchObject({ ok: false, status: 403 });
      // The other player is never told about the block.
      expect(JSON.stringify(answer)).not.toMatch(/block/i);
    }
    blocks.mockResolvedValue([{ blockerId: 'me' }] as never);
    expect(await contactAllowed('me', 'them', 'message')).toMatchObject({
      message: expect.stringContaining('Unblock'),
    });
  });

  it('lets nobody write to or challenge a suspended player, without saying why', async () => {
    vi.mocked(prisma.friendship.findFirst).mockResolvedValue({ id: 'f' } as never);
    const suspended = { ...player, suspendedAt: new Date(), suspendedUntil: null };
    vi.mocked(prisma.user.findUnique).mockResolvedValue(suspended as never);
    for (const kind of ['message', 'challenge'] as const) {
      const answer = await contactAllowed('me', 'them', kind);
      expect(answer).toMatchObject({ ok: false, status: 403 });
      expect(JSON.stringify(answer)).not.toMatch(/suspend/i);
    }
  });

  it('also ends the friendship and the offers waiting between them', async () => {
    expect(await blockPlayer('me', 'them')).toBe('ok');
    expect(prisma.friendship.deleteMany).toHaveBeenCalledTimes(1);
    expect(vi.mocked(prisma.trade.updateMany).mock.calls[0]![0]).toMatchObject({
      where: { status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  });

  it('withdraws unanswered challenges and clears unread messages from them', async () => {
    await blockPlayer('me', 'them');
    expect(vi.mocked(prisma.wikiBattle.updateMany).mock.calls[0]![0]).toMatchObject({
      where: { status: 'pending' },
      data: { status: 'cancelled' },
    });
    expect(prisma.directMessage.updateMany).toHaveBeenCalledWith({
      where: { senderId: 'them', receiverId: 'me', readAt: null },
      data: { readAt: expect.any(Date) },
    });
  });

  it('refuses the game’s own account and unknown players', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ isHouse: true } as never);
    expect(await blockPlayer('me', 'house')).toBe('not_found');
    expect(prisma.userBlock.createMany).not.toHaveBeenCalled();
  });
});
