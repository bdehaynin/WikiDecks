import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { hasRunningLegacyMatch, legacyDuelsRetired } from './legacy-duels';

vi.mock('@/lib/prisma', () => ({
  prisma: {
    tacticalDuel: { count: vi.fn(async () => 0) },
    roomMember: { count: vi.fn(async () => 0) },
    roomInvite: { count: vi.fn(async () => 0) },
  },
}));

beforeEach(() => vi.clearAllMocks());

describe('retired duels page', () => {
  it('sends a player with nothing in progress to /battle', async () => {
    expect(await hasRunningLegacyMatch('u-1')).toBe(false);
  });

  it('keeps the page for a running tactical duel, room, or pending room invite', async () => {
    vi.mocked(prisma.tacticalDuel.count).mockResolvedValueOnce(1);
    expect(await hasRunningLegacyMatch('u-1')).toBe(true);
    vi.mocked(prisma.roomMember.count).mockResolvedValueOnce(1);
    expect(await hasRunningLegacyMatch('u-1')).toBe(true);
    vi.mocked(prisma.roomInvite.count).mockResolvedValueOnce(1);
    expect(await hasRunningLegacyMatch('u-1')).toBe(true);
    expect(vi.mocked(prisma.tacticalDuel.count).mock.calls[0]![0]).toMatchObject({
      where: { status: { in: ['CHALLENGED', 'ACTIVE'] } },
    });
  });

  it('answers 410 to anything that would start a new legacy match', async () => {
    const res = legacyDuelsRetired();
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ code: 'DUELS_RETIRED' });
  });
});
