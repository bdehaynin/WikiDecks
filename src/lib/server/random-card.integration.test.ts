/** Opt-in: point RANDOM_CARD_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { getRandomCard } from './random-card';

vi.mock('server-only', () => ({}));

/** Lands on a Legendary card (see `surpriseRarity`). */
const LEGENDARY = 0;

describe.skipIf(!process.env.RANDOM_CARD_TEST_DATABASE_URL)('a random card of the catalog', () => {
  const run = randomUUID().replaceAll('-', '').slice(0, 20);
  const ids = Array.from({ length: 5 }, (_, n) => `surprise${n}${run}`);

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.RANDOM_CARD_TEST_DATABASE_URL;
    for (const id of ids)
      await prisma.card.create({
        data: {
          id,
          wikiTitle: id,
          displayTitle: id,
          snippet: 'x',
          rarity: 'LEGENDARY',
          imageUrl: 'https://upload.wikimedia.org/x.jpg',
        },
      });
  });
  afterAll(async () => {
    await prisma.card.deleteMany({ where: { id: { in: ids } } });
  });

  it('shows any card of the rarity drawn, not always the same one', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const card = await getRandomCard(LEGENDARY);
      expect(card?.rarity).toBe('LEGENDARY');
      seen.add(card!.id);
    }
    expect(seen.size).toBeGreaterThan(2);
  });

  it('still shows a card when the rarity drawn has none', async () => {
    const commons = await prisma.card.count({ where: { rarity: 'COMMON' } });
    const card = await getRandomCard(0.999);
    expect(card).not.toBeNull();
    if (commons === 0) expect(card!.rarity).not.toBe('COMMON');
  });
});
