import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  guildMember: { findUnique: vi.fn() },
  guildMessage: { count: vi.fn(), create: vi.fn() },
  achievement: { upsert: vi.fn(), findMany: vi.fn() },
  userAchievement: { createMany: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: vi.fn((run) => run(tx)) } }));

import { CHAT_BURST_LIMIT, postGuildMessage } from './guilds';

beforeEach(() => {
  vi.resetAllMocks();
  tx.guildMember.findUnique.mockResolvedValue({ guildId: 'g' });
  tx.achievement.findMany.mockResolvedValue([]);
  tx.achievement.upsert.mockResolvedValue({ id: 'voice' });
});

describe('guild chat flood limit', () => {
  it('posts while the player is under the burst limit', async () => {
    tx.guildMessage.count.mockResolvedValue(CHAT_BURST_LIMIT - 1);
    tx.guildMessage.create.mockResolvedValue({
      id: 'm',
      content: 'Hello',
      createdAt: new Date('2026-12-19T09:00:00Z'),
      author: { id: 'u', username: 'Ana', isBot: false, avatar: null, avatarCard: null },
    });
    const result = await postGuildMessage('u', 'g', 'Hello');
    expect(result.kind).toBe('ok');
  });

  it('refuses a message once the player sent too many in a few seconds', async () => {
    tx.guildMessage.count.mockResolvedValue(CHAT_BURST_LIMIT);
    expect(await postGuildMessage('u', 'g', 'Spam')).toEqual({ kind: 'rate_limited' });
    expect(tx.guildMessage.create).not.toHaveBeenCalled();
  });
});
