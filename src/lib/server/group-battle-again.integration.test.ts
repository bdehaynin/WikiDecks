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
