/** Opt-in: point BATTLES_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { recentBattleLine } from '@/lib/recent-battles';
import { owesMove } from '@/lib/wiki-battle';
import { readFinishedBattles, readTurnStates } from './battle-turns';

describe.skipIf(!process.env.BATTLES_TEST_DATABASE_URL)('parts of a stored battle', () => {
  const tag = randomUUID().slice(0, 8);
  const [ann, bob] = [`ann-${tag}`, `bob-${tag}`] as const;
  const card = {
    copyId: 'copy',
    title: 'Mount Fuji',
    isSensitive: false,
    categories: ['Volcanoes'],
  };
  const player = (id: string, deck: object[], hp = 40) => {
    return { id, username: id, deck, hp, maxHp: 100, used: [] };
  };
  const turn = {
    attackerId: ann,
    defenderId: bob,
    card,
    correct: 0,
    total: 2,
    damage: 60,
    hpBefore: 60,
    hpAfter: 0,
    review: [{ prompt: 'Which country?', answer: 'Japan', chosen: null, correct: false }],
  };
  const base = { turnUserId: null, quizzes: {}, pending: null, history: [], winnerId: null };
  const states: Record<string, Prisma.InputJsonValue> = {
    // Battles made before `pending` existed do not have it at all.
    choosing: { players: [player(ann, [card]), player(bob, [])] },
    attacked: {
      ...base,
      players: [player(ann, [card]), player(bob, [card])],
      turnUserId: ann,
      pending: { cardId: 'copy', attackerId: ann, answers: [] },
    },
    over: {
      ...base,
      players: [player(ann, [card]), player(bob, [card], 0)],
      history: [turn],
      winnerId: ann,
      reason: 'ko',
    },
  };
  const id = (name: string) => `${name}-${tag}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.BATTLES_TEST_DATABASE_URL;
    for (const one of [ann, bob])
      await prisma.user.create({
        data: { id: one, username: one, email: `${one}@example.invalid` },
      });
    for (const [name, state] of Object.entries(states))
      await prisma.wikiBattle.create({
        data: { id: id(name), challengerId: ann, opponentId: bob, state, expiresAt: new Date() },
      });
  });
  afterAll(async () => {
    await prisma.wikiBattle.deleteMany({ where: { challengerId: ann } });
    await prisma.user.deleteMany({ where: { id: { in: [ann, bob] } } });
  });

  it('says who has to play, without the cards', async () => {
    const turns = await readTurnStates(Object.keys(states).map(id));
    expect(owesMove('deck_selection', turns.get(id('choosing'))!, ann)).toBe(false);
    expect(owesMove('deck_selection', turns.get(id('choosing'))!, bob)).toBe(true);
    expect(owesMove('active', turns.get(id('attacked'))!, bob)).toBe(true);
    expect(owesMove('active', turns.get(id('attacked'))!, ann)).toBe(false);
    expect(turns.get(id('over'))!.winnerId).toBe(ann);
    expect(JSON.stringify([...turns.values()])).not.toContain('Fuji');
  });

  it('gives the feed the same line as the whole record', async () => {
    const at = new Date();
    const part = (await readFinishedBattles([id('over')])).get(id('over'))!;
    expect(JSON.stringify(part)).not.toContain('Volcanoes');
    const line = recentBattleLine('b', part, at);
    expect(line).toEqual(recentBattleLine('b', states.over as never, at));
    expect(line).toMatchObject({ winnerHpPercent: 40, decisiveCard: 'Mount Fuji', reason: 'ko' });
  });
});
