import { beforeEach, describe, expect, it, vi } from 'vitest';

const routes = vi.hoisted(() => ({
  collection: vi.fn(),
  settings: vi.fn(),
  tags: vi.fn(),
  gifts: vi.fn(),
  recap: vi.fn(),
  steps: vi.fn(),
  other: vi.fn(),
}));
vi.mock('@/app/api/collection/route', () => ({ GET: routes.collection }));
vi.mock('@/app/api/user/settings/route', () => ({ GET: routes.settings }));
vi.mock('@/app/api/collection/tag-colors/route', () => ({ GET: routes.tags }));
vi.mock('@/app/api/gifts/pro/route', () => ({ GET: routes.gifts }));
vi.mock('@/app/api/recap/route', () => ({ GET: routes.recap }));
vi.mock('@/app/api/first-steps/route', () => ({ GET: routes.steps }));
vi.mock('@/app/api/achievements/summary/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/auctions/bids/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/auctions/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/achievements/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/quests/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/daily/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/friends/feed/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/friends/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/notifications/route', () => ({ GET: routes.other }));
vi.mock('@/app/api/packs/rotation/me/route', () => ({ GET: routes.other }));

import { GET } from './route';

const ask = async (read: string) =>
  (await GET(new Request(`https://example.test/api/together?read=${read}`))).json();

describe('GET /api/together', () => {
  beforeEach(() => vi.clearAllMocks());

  it('answers each read as its own route does, and runs no other', async () => {
    routes.collection.mockResolvedValue(Response.json({ coins: 12 }));
    routes.recap.mockResolvedValue(Response.json({ available: true }));
    expect(await ask('balance,recap')).toEqual({
      balance: { coins: 12 },
      recap: { available: true },
    });
    expect(routes.collection.mock.calls[0]![0].url).toBe(
      'https://example.test/api/collection?limit=0',
    );
    expect(routes.recap.mock.calls[0]![0].url).toBe('https://example.test/api/recap?check=1');
    expect(routes.settings).not.toHaveBeenCalled();
  });

  it('leaves out a read that is refused or breaks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    routes.settings.mockResolvedValue(Response.json({ error: 'Sign in.' }, { status: 401 }));
    routes.tags.mockRejectedValue(new Error('down'));
    routes.gifts.mockResolvedValue(Response.json({ gifts: [] }));
    expect(await ask('settings,tags,gifts')).toEqual({ gifts: { gifts: [] } });
  });
});
