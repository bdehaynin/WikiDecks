import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  query: vi.fn(),
  users: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.query, user: { findMany: mocks.users } },
}));

import { GET } from './route';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue('self');
  mocks.query.mockResolvedValue([]);
  mocks.users.mockResolvedValue([]);
});

describe('GET /api/messages/threads', () => {
  it('requires sign-in', async () => {
    mocks.session.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('returns every conversation summary and exact unread totals from the database', async () => {
    const summaries = Array.from({ length: 205 }, (_, index) => ({
      peerId: `peer-${index}`,
      unread: BigInt(index === 204 ? 247 : index % 3),
      content: `latest-${index}`,
      createdAt: new Date(1_800_000_000_000 - index * 1_000),
      senderId: index % 2 === 0 ? 'self' : `peer-${index}`,
    }));
    mocks.query.mockResolvedValue(summaries);
    mocks.users.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => ({
        id,
        username: id,
        avatar: null,
        avatarCardId: null,
        avatarFocalX: 50,
        avatarFocalY: 50,
        avatarCard: null,
      })),
    );

    const response = await GET();
    const body = await response.json();

    expect(body.threads).toHaveLength(205);
    expect(body.threads[204]).toMatchObject({
      userId: 'peer-204',
      unread: 247,
      lastMessage: { content: 'latest-204', isMine: true },
    });
    const queryTemplate = mocks.query.mock.calls[0]?.[0];
    expect(queryTemplate).toBeDefined();
    const queryText = (queryTemplate as TemplateStringsArray).join('?');
    expect(queryText).toContain('GROUP BY "peerId"');
    expect(queryText).toContain('CROSS JOIN LATERAL');
    expect(queryText).not.toContain('LIMIT 200');
    expect(mocks.users).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: expect.arrayContaining(['peer-204']) } } }),
    );
  });

  it('returns a controlled error if the summary query fails', async () => {
    mocks.query.mockRejectedValue(new Error('database unavailable'));
    const response = await GET();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Could not load threads.' });
  });
});
