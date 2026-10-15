/** Opt-in integration checks. Use a dedicated disposable database branch. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/lib/prisma';
import type { Prisma } from '../src/generated/prisma/client';
import {
  battleAction,
  challengeFriend,
  createParty,
  partyAction,
} from '../src/lib/server/wiki-battles';
import { hasBattleLockedCopy } from '../src/lib/server/battle-copy-lock';
import type { BattleState, PartyState } from '../src/lib/wiki-battle';

const log = (message: string) => process.stdout.write(message + '\n');

async function main() {
  assert(
    process.env.BATTLE_TEST_DATABASE_URL,
    'Set BATTLE_TEST_DATABASE_URL to an isolated disposable branch.',
  );
  // Never silently fall back to the repository's production DATABASE_URL.
  process.env.DATABASE_URL = process.env.BATTLE_TEST_DATABASE_URL;
  const prefix = `battle-test-${randomUUID().slice(0, 8)}`;
  const players = await Promise.all(
    [0, 1, 2].map((i) =>
      prisma.user.create({
        select: { id: true },
        data: {
          username: `${prefix}-${i}`,
          email: `${prefix}-${i}@example.invalid`,
          coins: 0,
        },
      }),
    ),
  );
  const [a, b, c] = players;
  assert(a && b && c);
  await prisma.friendship.create({
    data: { requesterId: a.id, addresseeId: b.id, status: 'ACCEPTED' },
  });
  const cards = [];
  for (let i = 0; i < 15; i += 1)
    cards.push(
      await prisma.card.create({
        select: { id: true },
        data: {
          wikiTitle: `${prefix}-article-${i}`,
          displayTitle: `Integration topic ${i}`,
          rarity: 'RARE',
          atk: 4925,
          def: 10000,
          snippet:
            'Earth is a terrestrial planet with extensive oceans and continents. Its atmosphere protects organisms from radiation. The surface supports diverse ecosystems.',
        },
      }),
    );
  const decks: string[][] = [];
  for (const player of players) {
    const copies = await Promise.all(
      cards
        .slice(0, 3)
        .map((card) => prisma.userCard.create({ data: { userId: player.id, cardId: card.id } })),
    );
    decks.push(copies.map((copy) => copy.id));
  }

  const match = await challengeFriend(a.id, b.id);
  await assert.rejects(battleAction(match.id, c.id, { action: 'read' }), /private/);
  await battleAction(match.id, b.id, { action: 'accept' });
  await Promise.all([
    battleAction(match.id, a.id, { action: 'submit_deck', cardIds: decks[0]! }),
    battleAction(match.id, b.id, { action: 'submit_deck', cardIds: decks[1]! }),
  ]);
  assert.equal(await prisma.$transaction((tx) => hasBattleLockedCopy(tx, decks[0]!)), true);
  await prisma.card.update({ where: { id: cards[0]!.id }, data: { atk: 1, def: 1 } });
  let lastDefender = '';
  for (let turn = 0; turn < 6; turn += 1) {
    const view = await battleAction(match.id, a.id, { action: 'read' });
    assert.equal(view.status, 'active');
    const attacker = view.players.find((p) => p.id === view.turnUserId)!;
    const defender = view.players.find((p) => p.id !== view.turnUserId)!;
    const card = attacker.deck.find((entry) => !attacker.used.includes(entry.copyId))!;
    assert.equal(card.def, 10000, 'Battle stats must remain snapshotted.');
    await battleAction(match.id, attacker.id, { action: 'submit_attack', cardId: card.copyId });
    const row = await prisma.wikiBattle.findUniqueOrThrow({ where: { id: match.id } });
    const state = row.state as unknown as BattleState;
    const quiz = state.quizzes[card.copyId]!;
    for (const q of quiz) {
      const answer = {
        action: 'submit_single_answer' as const,
        cardId: card.copyId,
        questionId: q.id,
        answer: q.answerIndex,
      };
      await battleAction(match.id, defender.id, answer);
      if (q !== quiz[quiz.length - 1]) {
        const retry = await battleAction(match.id, defender.id, {
          ...answer,
          answer: (q.answerIndex + 1) % 4,
        });
        assert.equal(retry.pending!.answers.at(-1)!.submitted, q.answerIndex);
      }
    }
    lastDefender = defender.id;
  }
  const result = await battleAction(match.id, a.id, { action: 'read' });
  assert.equal(result.status, 'completed');
  assert.equal(result.winnerId, lastDefender);
  assert.equal(result.history.length, 6);
  assert(result.history.every((h) => h.damage === 0));
  assert.equal(await prisma.$transaction((tx) => hasBattleLockedCopy(tx, decks[0]!)), false);
  const balances = await prisma.user.findMany({
    where: { id: { in: [a.id, b.id] } },
    select: { id: true, coins: true },
  });
  for (const p of balances) assert.equal(p.coins, p.id === lastDefender ? 50 : 10);
  log(
    'PASS: concurrent deck locking, snapshots, private keys, six alternating turns, exact tie, 50/10 settlement and copy release.',
  );

  const surrender = await challengeFriend(a.id, b.id);
  await battleAction(surrender.id, b.id, { action: 'accept' });
  const forfeits = await Promise.allSettled(
    [0, 1].map(() => battleAction(surrender.id, a.id, { action: 'forfeit' })),
  );
  assert.equal(forfeits.filter((r) => r.status === 'fulfilled').length, 1);
  const after = await prisma.user.findUniqueOrThrow({
    where: { id: b.id },
    select: { coins: true },
  });
  assert.equal(after.coins, balances.find((p) => p.id === b.id)!.coins + 50);
  const challenges = await Promise.allSettled([0, 1].map(() => challengeFriend(a.id, b.id)));
  assert.equal(challenges.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(challenges.filter((r) => r.status === 'rejected').length, 1);
  log(
    'PASS: simultaneous forfeits pay once; concurrent challenges enforce the three-per-day quota.',
  );

  const { code } = await createParty(c.id);
  await Promise.all([
    partyAction(code, a.id, { action: 'join' }),
    partyAction(code, b.id, { action: 'join' }),
  ]);
  await partyAction(code, a.id, { action: 'propose', cardId: decks[0]![0]! });
  let view = await partyAction(code, c.id, { action: 'start' });
  assert.equal(view.total, 15);
  const room = await prisma.wikiParty.findUniqueOrThrow({ where: { code } });
  const state = room.state as unknown as PartyState;
  const q = state.questions[0]!.quiz;
  await partyAction(code, b.id, { action: 'answer', index: 0, answer: q.answerIndex });
  await partyAction(code, b.id, { action: 'answer', index: 0, answer: (q.answerIndex + 1) % 4 });
  async function expirePhase() {
    const current = await prisma.wikiParty.findUniqueOrThrow({ where: { code } });
    const currentState = current.state as unknown as PartyState;
    currentState.endsAt = Date.now() - 1;
    await prisma.wikiParty.update({
      where: { code },
      data: { state: JSON.parse(JSON.stringify(currentState)) as Prisma.InputJsonValue },
    });
  }
  await expirePhase();
  await assert.rejects(
    partyAction(code, a.id, { action: 'answer', index: 0, answer: 0 }),
    /closed/,
  );
  view = await partyAction(code, b.id, { action: 'read' });
  assert.equal(view.reveal!.points, 20);
  assert.equal(view.players.find((p) => p.id === b.id)!.score, 20);
  for (let i = 0; i < 29; i += 1) {
    await expirePhase();
    view = await partyAction(code, b.id, { action: 'read' });
  }
  assert.equal(view.phase, 'finished');
  assert.equal(view.ranking[0]!.id, b.id);
  assert.equal(
    (await prisma.user.findUniqueOrThrow({ where: { id: b.id }, select: { coins: true } })).coins,
    after.coins,
  );
  log(
    'PASS: concurrent group joins, catalogue top-up to 15, timed reveal, late-answer rejection, missing-player scoring, host-independent completion and no coin payout.',
  );
  log(`Synthetic fixtures remain only on the disposable branch (${prefix}).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
