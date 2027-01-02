/** Opt-in: point BATTLES_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import type { PartyState } from '@/lib/wiki-battle';
import { battleHub, partyAction, playAgain } from './wiki-battles';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.BATTLES_TEST_DATABASE_URL)('another game with the same group', () => {
  const tag = randomUUID().slice(0, 8);
  const players = ['ann', 'bob', 'cat', 'dan'].map((name) => `${name}-${tag}`);
  const [ann, bob, cat, outsider] = players as [string, string, string, string];
  const code = 'AGAIN2';

  const game = (codes: string) => prisma.wikiParty.findUniqueOrThrow({ where: { code: codes } });
  const setStatus = (codes: string, phase: PartyState['phase']) =>
    prisma.$executeRaw`UPDATE "wiki_parties" SET "status" = ${phase},
      "state" = jsonb_set("state", '{phase}', to_jsonb(${phase}::text)) WHERE "code" = ${codes}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.BATTLES_TEST_DATABASE_URL;
    for (const one of players)
      await prisma.user.create({
        data: { id: one, username: one, email: `${one}@example.invalid` },
      });
  });
  beforeEach(async () => {
    await prisma.wikiParty.deleteMany({ where: { creatorId: { in: players } } });
    const state: PartyState = {
      players: [ann, bob, cat].map((id) => ({ id, username: id, card: null, score: 10 })),
      questions: [],
      index: 0,
      phase: 'finished',
      endsAt: null,
      answers: {},
      reveal: null,
    };
    await prisma.wikiParty.create({
      data: {
        code,
        hostId: ann,
        creatorId: ann,
        status: 'finished',
        memberIds: [ann, bob, cat],
        state: state as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: players } } });
  });

  it('plays as many questions as the host asked for, and offers as many next time', async () => {
    const cards = Array.from({ length: 12 }, (_, n) => `long-${n}-${tag}`);
    await prisma.card.createMany({
      data: cards.map((id) => ({ id, wikiTitle: id, displayTitle: id, snippet: 'x' })),
    });
    await prisma.triviaQuestion.createMany({
      data: cards.map((cardId) => ({
        cardId,
        question: `What is ${cardId}?`,
        options: ['a', 'b', 'c', 'd'],
        correctIndex: 0,
        explanation: 'x',
      })),
    });
    try {
      const { code: first } = await playAgain(code, ann);
      for (const id of [bob, cat]) await partyAction(first, id, { action: 'join' });
      expect(await partyAction(first, bob, { action: 'read' })).toMatchObject({ length: 15 });
      await prisma.$executeRaw`UPDATE "wiki_parties"
        SET "state" = jsonb_set("state", '{filler}', ${JSON.stringify(cards)}::jsonb)
        WHERE "code" = ${first}`;
      await partyAction(first, ann, { action: 'start', length: 5 });
      expect(await partyAction(first, bob, { action: 'read' })).toMatchObject({
        phase: 'question',
        total: 5,
      });

      await setStatus(first, 'finished');
      const { code: second } = await playAgain(first, bob);
      expect(await partyAction(second, bob, { action: 'read' })).toMatchObject({ length: 5 });
    } finally {
      await prisma.card.deleteMany({ where: { id: { in: cards } } });
    }
  });

  it('puts everyone in one waiting room, even when they all press at once', async () => {
    const before = await game(code);
    const opened = await Promise.all([ann, bob, cat, bob].map((id) => playAgain(code, id)));
    expect(new Set(opened.map((party) => party.code)).size).toBe(1);
    const next = await game(opened[0]!.code);
    expect(next.status).toBe('lobby');
    expect([...next.memberIds].sort()).toEqual([ann, bob, cat].sort());
    expect(await prisma.wikiParty.count({ where: { memberIds: { has: ann } } })).toBe(2);
    // The finished game is still the same one, result included.
    const after = await game(code);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect((after.state as unknown as PartyState).players.map((p) => p.score)).toEqual([
      10, 10, 10,
    ]);
  });

  it('counts the games each player won, from one game to the next', async () => {
    const won = async (room: string, id: string, scores: Record<string, number>) => {
      const { state } = await game(room);
      const over = state as unknown as PartyState;
      over.phase = 'finished';
      over.players = Object.entries(scores).map(([player, score]) => ({
        id: player,
        username: player,
        card: null,
        score,
      }));
      await prisma.wikiParty.update({
        where: { code: room },
        data: {
          status: 'finished',
          memberIds: Object.keys(scores),
          state: over as unknown as Prisma.InputJsonValue,
        },
      });
      return (await partyAction(room, id, { action: 'read' })).wins;
    };
    // One game alone keeps no count.
    expect(await won(code, ann, { [ann]: 50, [bob]: 20 })).toEqual({});
    const second = await playAgain(code, ann);
    expect((await partyAction(second.code, ann, { action: 'read' })).wins).toEqual({ [ann]: 1 });
    expect(await won(second.code, bob, { [ann]: 10, [bob]: 20 })).toEqual({ [ann]: 1, [bob]: 1 });
    const third = await playAgain(second.code, bob);
    expect(await won(third.code, bob, { [bob]: 20, [cat]: 20 })).toEqual({ [bob]: 2, [cat]: 1 });
  });

  it('shows everyone the reactions to an answer, and keeps the ones sent at the same moment', async () => {
    await setStatus(code, 'reveal');
    const react = (id: string, reaction: number, index = 0) =>
      partyAction(code, id, { action: 'react', index, reaction });
    await Promise.all([react(ann, 0), react(bob, 3), react(cat, 0)]);
    await react(bob, 2);
    // Too late for that answer: nothing happens, and nobody is told off.
    await react(cat, 4, 7);
    const seen = await partyAction(code, ann, { action: 'read' });
    expect(seen.reactions).toEqual({ [ann]: 0, [bob]: 2, [cat]: 0 });
    await expect(react(outsider, 0)).rejects.toThrow('Join this group first.');
  });

  it('tells the others who is waiting for them, until that game starts', async () => {
    const next = await playAgain(code, bob);
    const seen = async (id: string) => (await partyAction(code, id, { action: 'read' })).next;
    expect(await seen(ann)).toEqual({ code: next.code, by: bob });
    // Came too late for the first game: can be in this one.
    expect(await seen(outsider)).toEqual({ code: next.code, by: bob });
    await partyAction(next.code, outsider, { action: 'join' });
    expect((await game(next.code)).memberIds).toContain(outsider);
    await setStatus(next.code, 'question');
    expect(await seen(ann)).toBeNull();
    await expect(playAgain(code, ann)).rejects.toThrow('already started');
  });

  it('lets the host, and nobody else, keep a player out of the group and its next games', async () => {
    const { code: room } = await playAgain(code, bob);
    for (const id of [ann, cat, outsider]) await partyAction(room, id, { action: 'join' });
    const remove = (by: string, playerId: string) =>
      partyAction(room, by, { action: 'remove', playerId });
    await expect(remove(ann, outsider)).rejects.toThrow('Only the host');
    await expect(remove(bob, bob)).rejects.toThrow('You are the host');
    await Promise.all([remove(bob, outsider), remove(bob, outsider)]);
    expect((await game(room)).memberIds).toEqual([bob, ann, cat]);
    await expect(partyAction(room, outsider, { action: 'join' })).rejects.toThrow('removed you');
    expect(await partyAction(room, outsider, { action: 'read' })).toMatchObject({ removed: true });
    expect(await partyAction(room, ann, { action: 'read' })).toMatchObject({ removed: false });
    // Not even through the game before, whose page shows the way to the next one.
    expect((await partyAction(code, outsider, { action: 'read' })).next).toBeNull();
    expect((await partyAction(code, ann, { action: 'read' })).next).not.toBeNull();
    // Gone before the host pressed: they may come back.
    await partyAction(room, cat, { action: 'leave' });
    await remove(bob, cat);
    await partyAction(room, cat, { action: 'join' });
    await setStatus(room, 'question');
    await expect(remove(bob, cat)).rejects.toThrow('already started');
    await setStatus(room, 'finished');
    const later = await playAgain(room, bob);
    await expect(partyAction(later.code, outsider, { action: 'join' })).rejects.toThrow('removed');
  });

  it('follows the group to its latest game', async () => {
    const second = await playAgain(code, ann);
    await playAgain(code, bob);
    await setStatus(second.code, 'finished');
    const third = await playAgain(second.code, ann);
    expect(third.code).not.toBe(second.code);
    // Still on the result of the first game.
    expect(await playAgain(code, cat)).toEqual(third);
    await setStatus(third.code, 'cancelled');
    const fourth = await playAgain(code, cat);
    expect([code, second.code, third.code]).not.toContain(fourth.code);
  });

  it('is for the players of a game that is over', async () => {
    await expect(playAgain(code, outsider)).rejects.toThrow('did not play');
    await expect(playAgain('ZZZZZZ', ann)).rejects.toThrow('No group');
    await setStatus(code, 'question');
    await expect(playAgain(code, ann)).rejects.toThrow('not over');
  });

  it('opens no more groups in a day than each player may', async () => {
    for (let i = 0; i < 3; i += 1) {
      const next = await playAgain(code, bob);
      await setStatus(next.code, 'finished');
    }
    await expect(playAgain(code, bob)).rejects.toThrow('Another player can press Play again');
    const next = await playAgain(code, ann);
    expect(await playAgain(code, bob)).toEqual(next);
  });

  it('says who won in the history, and the place of the player who looks', async () => {
    const play = (scores: number[]) => prisma.$executeRaw`
      UPDATE "wiki_parties" SET "state" = jsonb_set("state", '{players}', ${JSON.stringify(
        [ann, bob, cat].map((id, n) => ({ id, username: id, card: null, score: scores[n] })),
      )}::jsonb) WHERE "code" = ${code}`;
    const seen = async (id: string) => (await battleHub(id)).parties[0]!.result;
    await play([10, 30, 10]);
    expect(await seen(bob)).toEqual({ rank: 1, winner: bob, winners: 1 });
    // Same score, same place: the next place down is skipped.
    expect(await seen(cat)).toEqual({ rank: 2, winner: bob, winners: 1 });
    await play([30, 10, 30]);
    expect(await seen(bob)).toEqual({ rank: 3, winner: ann, winners: 2 });
    await play([0, 0, 0]);
    expect(await seen(bob)).toEqual({ rank: 1, winner: null, winners: 0 });
    await setStatus(code, 'cancelled');
    expect(await seen(bob)).toBeNull();
  });
});
