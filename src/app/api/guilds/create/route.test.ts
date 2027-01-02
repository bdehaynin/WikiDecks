import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ userId: vi.fn(), createGuild: vi.fn() }));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.userId }));
vi.mock('@/lib/server/guilds', () => ({ createGuild: mocks.createGuild }));

import { POST } from './route';

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/guilds/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

describe('POST /api/guilds/create', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userId.mockResolvedValue('ada');
    mocks.createGuild.mockResolvedValue({ kind: 'ok', guild: { id: 'g1' } });
  });

  it('draws another tag when the one it drew itself is taken', async () => {
    mocks.createGuild.mockResolvedValueOnce({ kind: 'tag_taken' });
    const response = await post({ name: 'The Archivists' });
    expect(response.status).toBe(201);
    expect(mocks.createGuild).toHaveBeenCalledTimes(2);
    for (const [, input] of mocks.createGuild.mock.calls)
      expect(input.tag).toMatch(/^[0-9A-F]{4}$/);
  });

  it('gives up after a few drawn tags', async () => {
    mocks.createGuild.mockResolvedValue({ kind: 'tag_taken' });
    expect((await post({ name: 'The Archivists' })).status).toBe(409);
    expect(mocks.createGuild).toHaveBeenCalledTimes(5);
  });

  it('says so when a tag the player chose is taken', async () => {
    mocks.createGuild.mockResolvedValue({ kind: 'tag_taken' });
    const response = await post({ name: 'The Archivists', tag: 'ARC' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'TAG_TAKEN' });
    expect(mocks.createGuild).toHaveBeenCalledTimes(1);
  });

  it('says what a guild costs when the player cannot pay', async () => {
    mocks.createGuild.mockResolvedValue({ kind: 'insufficient', required: 2500 });
    const response = await post({ name: 'The Archivists' });
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      error: 'Creating a guild costs 2,500 WikiCoins.',
      required: 2500,
    });
  });

  it('refuses a name that is too short before touching the database', async () => {
    expect((await post({ name: 'ab' })).status).toBe(400);
    expect(mocks.createGuild).not.toHaveBeenCalled();
  });
});
