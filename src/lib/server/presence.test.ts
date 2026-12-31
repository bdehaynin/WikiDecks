import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { markSeen } from './presence';

vi.mock('@/lib/prisma', () => ({ prisma: { user: { updateMany: vi.fn() } } }));

const updateMany = vi.mocked(prisma.user.updateMany);
const now = new Date('2026-12-31T12:00:00Z');
const from = (zone?: string) =>
  new Request('http://localhost/api/notifications', {
    headers: zone ? { 'x-time-zone': zone } : {},
  });

beforeEach(() => {
  updateMany.mockReset().mockResolvedValue({ count: 1 });
});

describe('markSeen', () => {
  it('writes only a mark older than four minutes, or a new time zone', async () => {
    await markSeen('u1', from('Asia/Tokyo'), now);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: 'u1',
        OR: [
          { lastSeenAt: null },
          { lastSeenAt: { lt: new Date('2026-12-31T11:56:00Z') } },
          { timeZone: null },
          { timeZone: { not: 'Asia/Tokyo' } },
        ],
      },
      data: { lastSeenAt: now, timeZone: 'Asia/Tokyo' },
    });
  });

  it('does not ask the database again for a player it has just marked', async () => {
    const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    await markSeen('u4', from('Asia/Tokyo'), now);
    await markSeen('u4', from('Asia/Tokyo'), later(3));
    expect(updateMany).toHaveBeenCalledTimes(1);
    await markSeen('u4', from('Europe/Paris'), later(3));
    expect(updateMany).toHaveBeenCalledTimes(2);
    await markSeen('u4', from('Asia/Tokyo'), later(4));
    expect(updateMany).toHaveBeenCalledTimes(3);
  });

  it('leaves the stored zone alone when the browser names none, or a false one', async () => {
    await markSeen('u2', from(), now);
    await markSeen('u2', from('Mars/Olympus'), now);
    for (const [call] of updateMany.mock.calls) {
      expect(call.data).toEqual({ lastSeenAt: now });
      expect(call.where?.OR).toHaveLength(2);
    }
  });

  it('never fails the read that carries it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    updateMany.mockRejectedValue(new Error('down'));
    await expect(markSeen('u3', from(), now)).resolves.toBeUndefined();
  });
});
