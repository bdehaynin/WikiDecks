import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $transaction: vi.fn(), $executeRaw: vi.fn(), $queryRaw: vi.fn() },
}));

import { prisma } from '@/lib/prisma';
import { plainMatches, plainPattern, writtenForms } from './plain-search';

const transaction = vi.mocked(prisma.$transaction);

beforeEach(() => {
  transaction.mockReset();
  transaction.mockResolvedValue([1, [{ id: 'card1' }]] as never);
});

describe('plainPattern', () => {
  it('needs three letters or more', () => {
    expect(plainPattern('Pokemon')).toBe('%pokemon%');
    expect(plainPattern('Pokémon')).toBe('%pokemon%');
    expect(plainPattern("Spider-Man's")).toBe('%spider mans%');
    expect(plainPattern('100% a')).toBe('%100\\% a%');
    expect(plainPattern('ab')).toBeNull();
    expect(plainPattern('1984')).toBeNull();
    expect(plainPattern(null)).toBeNull();
  });
});

describe('writtenForms', () => {
  it('spells the longest word, or the whole phrase when every word is short', () => {
    expect(writtenForms(['spider', 'man'])).toEqual(expect.arrayContaining(['spider', 'spidér']));
    expect(writtenForms(['spiderman'])).toEqual(
      expect.arrayContaining(['spider-man', 'spider man']),
    );
    expect(writtenForms(['batma'])).not.toContain('bat-ma');
    expect(writtenForms(['x', 'men'])).toContain('x-men');
    expect(writtenForms(['x', 'men'])).not.toContain('men');
    expect(writtenForms(['pele'])).not.toContain('pele');
    expect(writtenForms([])).toEqual([]);
  });
});

describe('plainMatches', () => {
  it('returns the cards found, in the catalogue or one list', async () => {
    await expect(plainMatches('pokemon', 'catalogue')).resolves.toEqual(['card1']);
    await expect(plainMatches('pokemon', { ownedBy: 'u1' })).resolves.toEqual(['card1']);
  });

  it('asks nothing when it cannot help', async () => {
    await expect(plainMatches('1984', 'catalogue')).resolves.toEqual([]);
    await expect(plainMatches('東京', 'catalogue')).resolves.toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('never fails the search it helps', async () => {
    transaction.mockRejectedValue(new Error('statement timeout'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(plainMatches('pokemon', 'auctions')).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });
});
