import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { getCollectionSetCards } from '@/lib/server/collections';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/collections', () => ({ getCollectionSetCards: vi.fn() }));

const mockedUser = vi.mocked(getCurrentUserId);
const mockedGetCards = vi.mocked(getCollectionSetCards);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUser.mockResolvedValue('u-1');
  mockedGetCards.mockResolvedValue({ cards: [], nextCursor: null });
});

describe('GET /api/collections/sets/cards', () => {
  it('lets visitors browse, with no owner, and checks the rarity', async () => {
    mockedUser.mockResolvedValue(null);
    expect(
      (await GET(new Request('http://localhost/api/collections/sets/cards?category=Science')))
        .status,
    ).toBe(200);
    expect(mockedGetCards).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ category: 'Science' }),
    );

    mockedGetCards.mockClear();
    mockedUser.mockResolvedValue('u-1');
    expect(
      (await GET(new Request('http://localhost/api/collections/sets/cards?rarity=bogus'))).status,
    ).toBe(400);
    expect(mockedGetCards).not.toHaveBeenCalled();
  });

  it('passes category, text and rarity filters to the bounded query', async () => {
    const request = new Request(
      'http://localhost/api/collections/sets/cards?category=Science&q=atom&rarity=RARE',
    );
    expect((await GET(request)).status).toBe(200);
    expect(mockedGetCards).toHaveBeenCalledWith('u-1', {
      category: 'Science',
      search: 'atom',
      rarity: 'RARE',
      cursor: null,
    });
  });
});
