import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: vi.fn(), $executeRaw: vi.fn(), $queryRaw: vi.fn() },
}));

import { prisma } from '@/lib/prisma';
import { accentMatches, accentPattern } from './accent-search';

const transaction = vi.mocked(prisma.$transaction);

beforeEach(() => {
  transaction.mockReset();
  transaction.mockResolvedValue([1, [{ id: 'card1' }]] as never);
});

describe('accentPattern', () => {
  it('is for plain searches of three letters or more', () => {
    expect(accentPattern('Pokemon')).toBe('%pokemon%');
    expect(accentPattern('elodie-beyonce')).toBe('%elodie_beyonce%');
    expect(accentPattern('100% a')).toBe('%100\\% a%');
    expect(accentPattern('Pokémon')).toBeNull();
    expect(accentPattern('ab')).toBeNull();
    expect(accentPattern('1984')).toBeNull();
    expect(accentPattern(null)).toBeNull();
  });
});

describe('accentMatches', () => {
  it('returns the cards found, in the catalogue or one list', async () => {
    await expect(accentMatches('pokemon', 'catalogue')).resolves.toEqual(['card1']);
    await expect(accentMatches('pokemon', { ownedBy: 'u1' })).resolves.toEqual(['card1']);
  });

  it('asks nothing when accents cannot help', async () => {
    await expect(accentMatches('Pokémon', 'catalogue')).resolves.toEqual([]);
    await expect(accentMatches('a b c', 'catalogue')).resolves.toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('never fails the search it helps', async () => {
    transaction.mockRejectedValue(new Error('statement timeout'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(accentMatches('pokemon', 'auctions')).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });
});
