import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { messageLimiter } from '@/lib/server/shared-rate-limit';
import { pushMessage } from '@/lib/server/friend-push';
import { GET, POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn(async () => 'me') }));
vi.mock('@/lib/server/shared-rate-limit', () => ({ messageLimiter: { attempt: vi.fn() } }));
vi.mock('@/lib/server/friend-push', () => ({ pushMessage: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    userBlock: { findMany: vi.fn() },
    friendship: { findFirst: vi.fn() },
    directMessage: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    card: { findMany: vi.fn() },
  },
}));

const newest = new Date('2027-01-01T10:00:00Z');
const message = (senderId: string, readAt: Date | null, createdAt = newest) => ({
  id: `m-${senderId}`,
  senderId,
  content: 'Hi',
  readAt,
  createdAt,
});
const read = async () => GET(new Request('http://localhost/api/messages?with=pal'));
const markRead = vi.mocked(prisma.directMessage.updateMany);
const messages = vi.mocked(prisma.directMessage.findMany);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    isBot: false,
    isHouse: false,
    allowStrangerMessages: true,
    allowStrangerChallenges: true,
  } as never);
  vi.mocked(prisma.userBlock.findMany).mockResolvedValue([]);
  vi.mocked(prisma.friendship.findFirst).mockResolvedValue({ id: 'f' } as never);
  messages.mockResolvedValue([]);
});

describe('GET /api/messages', () => {
  it('marks as read the messages it shows, not one that lands meanwhile', async () => {
    messages.mockResolvedValue([message('pal', null)] as never);
    expect((await read()).status).toBe(200);
    expect(markRead.mock.calls[0]![0].where).toEqual({
      senderId: 'pal',
      receiverId: 'me',
      readAt: null,
      createdAt: { lte: newest },
    });
  });

  it('writes nothing for an open chat where nothing is new', async () => {
    messages.mockResolvedValue([message('me', null), message('pal', newest)] as never);
    expect(await (await read()).json()).toMatchObject({
      canSend: true,
      canTrade: true,
      blocked: false,
    });
    expect(markRead).not.toHaveBeenCalled();
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.userBlock.findMany).toHaveBeenCalledTimes(1);
  });

  it('says who blocked whom only to the one who did', async () => {
    vi.mocked(prisma.userBlock.findMany).mockResolvedValue([{ blockerId: 'me' }] as never);
    expect(await (await read()).json()).toMatchObject({ canSend: false, blocked: true });
    vi.mocked(prisma.userBlock.findMany).mockResolvedValue([{ blockerId: 'pal' }] as never);
    expect(await (await read()).json()).toMatchObject({ canSend: false, blocked: false });
  });

  it('offers a trade only between friends who can still reach each other', async () => {
    vi.mocked(prisma.friendship.findFirst).mockResolvedValue(null);
    expect(await (await read()).json()).toMatchObject({ canSend: true, canTrade: false });
    vi.mocked(prisma.friendship.findFirst).mockResolvedValue({ id: 'f' } as never);
    vi.mocked(prisma.userBlock.findMany).mockResolvedValue([{ blockerId: 'me' }] as never);
    expect(await (await read()).json()).toMatchObject({ canSend: false, canTrade: false });
  });

  it('answers 404 for a player that does not exist', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    expect((await read()).status).toBe(404);
    expect(messages).not.toHaveBeenCalled();
  });
});

describe('POST /api/messages', () => {
  const send = async (content: string) =>
    POST(
      new Request('http://localhost/api/messages', {
        method: 'POST',
        body: JSON.stringify({ receiverId: 'pal', content }),
      }),
    );
  beforeEach(() => {
    vi.mocked(prisma.directMessage.create).mockImplementation((({
      data,
    }: {
      data: { content: string };
    }) => Promise.resolve({ id: 'm-new', senderId: 'me', createdAt: newest, ...data })) as never);
    vi.mocked(messageLimiter.attempt).mockResolvedValue({ allowed: true } as never);
  });

  it('answers with the card a link shows, and tells the other player', async () => {
    const id = 'cmabcdefghijklmnopqrstuvw';
    vi.mocked(prisma.card.findMany).mockResolvedValue([
      { id, wikiTitle: 'Cat', displayTitle: 'Cat', rarity: 'RARE', isSensitive: false },
    ] as never);
    const response = await send(`http://localhost/card/${id}`);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      message: { isMine: true, card: { id, displayTitle: 'Cat', rarity: 'RARE' } },
    });
    expect(pushMessage).toHaveBeenCalledWith({ id: 'm-new', senderId: 'me', receiverId: 'pal' });
  });

  it('says which group battle a message invites to', async () => {
    await send('http://localhost/battle/group/ABC234');
    expect(pushMessage).toHaveBeenCalledWith(expect.objectContaining({ partyCode: 'ABC234' }));
  });

  it('keeps nothing from a player who sends too fast', async () => {
    vi.mocked(messageLimiter.attempt).mockResolvedValue({ allowed: false } as never);
    expect((await send('Hi')).status).toBe(429);
    expect(prisma.directMessage.create).not.toHaveBeenCalled();
    expect(pushMessage).not.toHaveBeenCalled();
  });
});
