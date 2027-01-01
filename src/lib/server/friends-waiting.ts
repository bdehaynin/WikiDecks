/**
 * lib/server/friends-waiting.ts
 * ---------------------------------------------------------------------------
 * Who waits for an absent player: what came in since they were last here, and
 * since the last email that told them. An offer they saw and left, or one an
 * earlier email named, is theirs to ignore: it is not named again. Players run
 * by the game never count: nobody is missing out on them.
 */

import 'server-only';

import { TURN_TIME_LEFT_MS, type Waiting } from '@/lib/friends-waiting';
import { prisma } from '@/lib/prisma';
import { readTurnStates } from '@/lib/server/battle-turns';
import { suspendedWhere } from '@/lib/server/suspended-now';
import { withRelated } from '@/lib/server/with-related';
import { owesMove } from '@/lib/wiki-battle';

export interface AbsentPlayer {
  id: string;
  lastSeenAt: Date | null;
}

/** Rows read for one batch of players. Newest first, so an old pile never hides what is new. */
const READ = 2_000;

/** Everyone who waits for each of these players. Players nobody waits for have no entry. */
export async function waitingFor(
  players: readonly AbsentPlayer[],
  now: Date,
): Promise<Map<string, Waiting[]>> {
  const found = new Map<string, Waiting[]>();
  const ids = players.flatMap((player) => (player.lastSeenAt ? [player.id] : []));
  if (ids.length === 0) return found;

  const told = new Map(
    (
      await prisma.emailNotice.groupBy({
        by: ['userId'],
        where: { userId: { in: ids }, kind: 'FRIENDS' },
        _max: { createdAt: true },
      })
    ).map((row) => [row.userId, row._max.createdAt]),
  );
  /** What is newer than this is news to the player. */
  const since = new Map(
    players.flatMap(({ id, lastSeenAt }) =>
      lastSeenAt
        ? [[id, Math.max(lastSeenAt.getTime(), told.get(id)?.getTime() ?? 0)] as const]
        : [],
    ),
  );
  const earliest = new Date(Math.min(...since.values()));
  const person = { isBot: false, isHouse: false, NOT: suspendedWhere(now) };
  const inTime = { gt: new Date(now.getTime() + TURN_TIME_LEFT_MS) };
  const sides = { select: { id: true, username: true, isBot: true } };

  const [battles, trades, requests] = await Promise.all([
    prisma.wikiBattle.findMany({
      where: {
        OR: [
          { opponentId: { in: ids }, challenger: person },
          { challengerId: { in: ids }, opponent: person },
        ],
        status: { in: ['pending', 'deck_selection', 'active'] },
        expiresAt: inTime,
        updatedAt: { gt: earliest },
      },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        expiresAt: true,
        challenger: sides,
        opponent: sides,
      },
      orderBy: { updatedAt: 'desc' },
      take: READ,
    }),
    prisma.trade.findMany({
      where: {
        receiverId: { in: ids },
        status: 'PENDING',
        createdAt: { gt: earliest },
        sender: person,
      },
      select: { receiverId: true, createdAt: true, sender: { select: { username: true } } },
      orderBy: { createdAt: 'desc' },
      take: READ,
    }),
    prisma.friendship.findMany({
      where: {
        addresseeId: { in: ids },
        status: 'PENDING',
        createdAt: { gt: earliest },
        requester: person,
      },
      select: { addresseeId: true, createdAt: true, requester: { select: { username: true } } },
      orderBy: { createdAt: 'desc' },
      take: READ,
    }),
  ]);

  function add(userId: string, at: Date, waiting: Waiting) {
    const from = since.get(userId);
    if (from === undefined || at.getTime() <= from) return;
    found.set(userId, [...(found.get(userId) ?? []), waiting]);
  }

  const turns = await readTurnStates(battles.map((battle) => battle.id));
  for (const battle of withRelated(battles, 'challenger', 'opponent')) {
    const state = turns.get(battle.id);
    if (!state) continue;
    for (const [player, rival] of [
      [battle.challenger, battle.opponent],
      [battle.opponent, battle.challenger],
    ] as const) {
      if (rival.isBot || !owesMove(battle.status, state, player.id)) continue;
      add(player.id, battle.updatedAt, {
        kind: battle.status === 'pending' ? 'challenge' : 'turn',
        name: rival.username,
        path: `/battle/${battle.id}`,
        ends: battle.expiresAt,
      });
    }
  }
  for (const trade of withRelated(trades, 'sender')) {
    add(trade.receiverId, trade.createdAt, {
      kind: 'trade',
      name: trade.sender.username,
      path: '/trades',
    });
  }
  for (const request of withRelated(requests, 'requester')) {
    add(request.addresseeId, request.createdAt, {
      kind: 'request',
      name: request.requester.username,
      path: '/friends',
    });
  }
  return found;
}
