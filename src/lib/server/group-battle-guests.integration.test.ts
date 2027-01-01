/** Opt-in: point BATTLES_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Prisma } from '@/generated/prisma/client';
import { PARTY_VISITOR_ID, partyGuestId } from '@/lib/party-guest';
import { prisma } from '@/lib/prisma';
import type { PartyState } from '@/lib/wiki-battle';
import { battleHub, handOverParties, partyAction, playAgain } from './wiki-battles';

vi.mock('server-only', () => ({}));

describe.skipIf(!process.env.BATTLES_TEST_DATABASE_URL)('guests in a group battle', () => {
  const tag = randomUUID().slice(0, 8);
  const [host, friend] = [`host-${tag}`, `friend-${tag}`];
  const [anna, ben] = [partyGuestId(`anna${tag}`), partyGuestId(`ben${tag}`)];
  const code = 'GUEST2';

  const row = () => prisma.wikiParty.findUniqueOrThrow({ where: { code } });
  const join = (id: string, name?: string) => partyAction(code, id, { action: 'join', name });
  const save = (state: Partial<PartyState>, memberIds: string[]) =>
    prisma.wikiParty.update({
      where: { code },
      data: {
        status: state.phase,
        memberIds,
        state: {
          players: memberIds.map((id) => ({ id, username: id, card: null, score: 0 })),
          questions: [],
          index: 0,
          phase: 'lobby',
          endsAt: null,
          answers: {},
          reveal: null,
          ...state,
        } as unknown as Prisma.InputJsonValue,
      },
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.BATTLES_TEST_DATABASE_URL;
    for (const id of [host, friend])
      await prisma.user.create({
        data: { id, username: id, email: `${id}@example.invalid` },
      });
  });
  beforeEach(async () => {
    await prisma.wikiParty.deleteMany({ where: { creatorId: { in: [host, friend] } } });
    await prisma.wikiParty.create({
      data: {
        code,
        hostId: host,
        creatorId: host,
        memberIds: [host],
        state: {},
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    await save({ phase: 'lobby' }, [host]);
  });
  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: [host, friend] } } });
  });

  it('lets them in under a name of their own, told apart from a player', async () => {
    const view = await join(anna, 'Anna');
    expect(view.you).toBe(anna);
    expect(view.players.map((p) => p.username)).toEqual([host, 'Anna (guest)']);
    // Pressed twice: one seat.
    expect((await join(anna, 'Other')).players).toHaveLength(2);
    await expect(join(ben, 'aNNa')).rejects.toThrow('already has that name');
    await expect(join(ben, host)).rejects.toThrow('already has that name');
    await expect(join(ben, 'no')).rejects.toThrow('3 to 24');
    await expect(join(ben)).rejects.toThrow('3 to 24');
    expect((await row()).memberIds).toEqual([host, anna]);
  });

  it('shows a visitor the waiting room, and lets them do nothing in it', async () => {
    const view = await partyAction(code, PARTY_VISITOR_ID, { action: 'read' });
    expect(view.players).toHaveLength(1);
    await expect(partyAction(code, PARTY_VISITOR_ID, { action: 'leave' })).rejects.toThrow();
  });

  it('keeps what needs an account from them, even with the host gone', async () => {
    await join(anna, 'Anna');
    await join(friend);
    for (const input of [
      { action: 'start' },
      { action: 'propose', cardId: 'x' },
      { action: 'remove', playerId: friend },
    ] as const)
      await expect(partyAction(code, anna, input)).rejects.toMatchObject({ status: 403 });
    await save({ phase: 'finished' }, [host, friend, anna]);
    await expect(playAgain(code, anna)).rejects.toThrow();
  });

  it('counts their answers like anyone else’s', async () => {
    await save(
      {
        phase: 'question',
        endsAt: Date.now() + 15_000,
        players: [host, friend, anna].map((id) => ({ id, username: id, card: null, score: 0 })),
        questions: [
          {
            card: { id: 'c', copyId: 'c', title: 'Cat', rarity: 'RARE' },
            proposedBy: null,
            quiz: { id: 'q', prompt: '?', options: ['a', 'b', 'c', 'd'], answerIndex: 2 },
          },
        ] as unknown as PartyState['questions'],
      },
      [host, friend, anna],
    );
    for (const [id, answer] of [
      [host, 0],
      [friend, 1],
      [anna, 2],
    ] as const)
      await partyAction(code, id, { action: 'answer', index: 0, answer });
    const view = await partyAction(code, anna, { action: 'read' });
    expect(view.phase).toBe('reveal');
    expect(view.ranking[0]).toMatchObject({ id: anna, score: 20, rank: 1 });
  });

  it('never makes one of them the host', async () => {
    await join(anna, 'Anna');
    await join(friend);
    await partyAction(code, host, { action: 'leave' });
    expect((await row()).hostId).toBe(friend);
    await partyAction(code, friend, { action: 'leave' });
    expect(await row()).toMatchObject({ status: 'cancelled', hostId: friend });
  });

  it('hands the group to a player, not a guest, when its host deletes their account', async () => {
    await join(anna, 'Anna');
    await join(friend);
    await prisma.$transaction((tx) => handOverParties(tx, host));
    expect(await row()).toMatchObject({ hostId: friend, memberIds: [anna, friend] });
  });

  it('keeps out a guest the host removed', async () => {
    await join(anna, 'Anna');
    await partyAction(code, host, { action: 'remove', playerId: anna });
    await expect(join(anna, 'Anna')).rejects.toMatchObject({ status: 403 });
  });

  it('names a guest who won in the players’ history', async () => {
    await join(anna, 'Anna');
    const played = (await row()).state as unknown as PartyState;
    played.players.find((p) => p.id === anna)!.score = 30;
    await save({ ...played, phase: 'finished' }, [host, anna]);
    const mine = (await battleHub(host)).parties.find((party) => party.code === code);
    expect(mine).toMatchObject({ result: { winner: 'Anna (guest)', rank: 2 } });
  });
});
