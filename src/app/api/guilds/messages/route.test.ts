/** Guild chat is for its members, both to read and to write. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { withChatCards } from '@/lib/server/chat-cards';
import { getGuildMessages, postGuildMessage } from '@/lib/server/guilds';
import { GET, POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/guilds', () => ({ getGuildMessages: vi.fn(), postGuildMessage: vi.fn() }));
vi.mock('@/lib/server/chat-cards', () => ({ withChatCards: vi.fn() }));

const read = (query: string) =>
  GET(new Request(`http://localhost/api/guilds/messages${query}`, { headers: {} }));
const write = (body: unknown) =>
  POST(
    new Request('http://localhost/api/guilds/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCurrentUserId).mockResolvedValue('u-1');
  vi.mocked(withChatCards).mockImplementation(async (messages) => messages as never);
});

describe('GET /api/guilds/messages', () => {
  it('requires sign-in, a guild and a real date', async () => {
    expect((await read('')).status).toBe(400);
    expect((await read('?guildId=g-1&before=yesterday')).status).toBe(400);
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await read('?guildId=g-1')).status).toBe(401);
    expect(getGuildMessages).not.toHaveBeenCalled();
  });

  it('keeps everyone else out', async () => {
    vi.mocked(getGuildMessages).mockResolvedValue(null);
    expect((await read('?guildId=g-1')).status).toBe(403);
    expect(withChatCards).not.toHaveBeenCalled();
  });

  it('pages back from the date asked for, with the cards shown in the messages', async () => {
    vi.mocked(getGuildMessages).mockResolvedValue({ messages: [{ id: 'm-1' }] } as never);
    const response = await read('?guildId=g-1&before=2027-01-01T00:00:00.000Z');
    expect(await response.json()).toEqual({ messages: [{ id: 'm-1' }] });
    expect(getGuildMessages).toHaveBeenCalledWith(
      'u-1',
      'g-1',
      new Date('2027-01-01T00:00:00.000Z'),
    );
    expect(withChatCards).toHaveBeenCalledWith([{ id: 'm-1' }], 'localhost');
  });
});

describe('POST /api/guilds/messages', () => {
  it.each([
    [{ content: 'Hello' }],
    [{ guildId: 'g-1' }],
    [{ guildId: 'g-1', content: '   ' }],
    [{ guildId: 'g-1', content: 'x'.repeat(1001) }],
  ])('refuses %j', async (body) => {
    expect((await write(body)).status).toBe(400);
    expect(postGuildMessage).not.toHaveBeenCalled();
  });

  it('requires sign-in', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await write({ guildId: 'g-1', content: 'Hello' })).status).toBe(401);
    expect(postGuildMessage).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'not_in_guild' }, 403],
    [{ kind: 'rate_limited' }, 429],
  ])('answers %j', async (result, status) => {
    vi.mocked(postGuildMessage).mockResolvedValue(result as never);
    expect((await write({ guildId: 'g-1', content: 'Hello' })).status).toBe(status);
  });

  it('posts the trimmed text as the signed-in player', async () => {
    vi.mocked(postGuildMessage).mockResolvedValue({ kind: 'ok', message: { id: 'm-2' } } as never);
    const response = await write({ guildId: 'g-1', content: '  Hello  ', userId: 'u-9' });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ message: { id: 'm-2' } });
    expect(postGuildMessage).toHaveBeenCalledWith('u-1', 'g-1', 'Hello');
  });
});
