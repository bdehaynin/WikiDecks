import { describe, expect, it, vi } from 'vitest';

import {
  hasBattleLockedCopy,
  isRoomIdle,
  isTacticalDuelIdle,
  lockUserCardRows,
  ROOM_IDLE_FINISH_MS,
  TACTICAL_IDLE_FORFEIT_MS,
} from './battle-copy-lock';

function makeTx() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    tacticalDuel: { findFirst: vi.fn().mockResolvedValue(null) },
    roomMember: { findFirst: vi.fn().mockResolvedValue(null) },
  } as unknown as Parameters<typeof hasBattleLockedCopy>[0] & {
    $queryRaw: ReturnType<typeof vi.fn>;
    tacticalDuel: { findFirst: ReturnType<typeof vi.fn> };
    roomMember: { findFirst: ReturnType<typeof vi.fn> };
  };
}

describe('battle copy locks', () => {
  it('locks unique owned-card rows in stable sorted order', async () => {
    const tx = makeTx();

    await lockUserCardRows(tx, ['copy-z', 'copy-a', 'copy-z']);

    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    const query = tx.$queryRaw.mock.calls[0]![0] as { text: string; values: unknown[] };
    expect(query.text).toContain('ORDER BY "id"');
    expect(query.text).toContain('FOR UPDATE');
    expect(query.values).toEqual(['copy-a', 'copy-z']);
  });

  it('skips empty row locks and battle queries for an empty selection', async () => {
    const tx = makeTx();

    await lockUserCardRows(tx, []);
    await expect(hasBattleLockedCopy(tx, [])).resolves.toBe(false);

    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.tacticalDuel.findFirst).not.toHaveBeenCalled();
    expect(tx.roomMember.findFirst).not.toHaveBeenCalled();
  });

  it('checks active tactical decks before room seats', async () => {
    const tx = makeTx();
    tx.tacticalDuel.findFirst.mockResolvedValue({ id: 'duel-1' });

    await expect(hasBattleLockedCopy(tx, ['copy-a', 'copy-b'])).resolves.toBe(true);

    expect(tx.tacticalDuel.findFirst).toHaveBeenCalledWith({
      where: {
        status: 'ACTIVE',
        updatedAt: { gt: expect.any(Date) },
        OR: [
          { challengerDeck: { hasSome: ['copy-a', 'copy-b'] } },
          { opponentDeck: { hasSome: ['copy-a', 'copy-b'] } },
        ],
      },
      select: { id: true },
    });
    expect(tx.roomMember.findFirst).not.toHaveBeenCalled();
    const where = tx.tacticalDuel.findFirst.mock.calls[0]![0].where as { updatedAt: { gt: Date } };
    // A duel untouched for the whole forfeit window no longer fields its copies.
    expect(Date.now() - where.updatedAt.gt.getTime()).toBeGreaterThanOrEqual(
      TACTICAL_IDLE_FORFEIT_MS,
    );
  });

  it('treats a duel as idle only after a full day without a move', () => {
    const now = Date.UTC(2026, 11, 15, 12);
    expect(isTacticalDuelIdle(new Date(now - TACTICAL_IDLE_FORFEIT_MS), now)).toBe(true);
    expect(isTacticalDuelIdle(new Date(now - TACTICAL_IDLE_FORFEIT_MS + 1), now)).toBe(false);
    expect(isTacticalDuelIdle(undefined, now)).toBe(false);
  });

  it('treats a group room as idle once a round has sat open for the idle window', () => {
    const now = Date.UTC(2026, 11, 16, 12);
    expect(isRoomIdle(new Date(now - ROOM_IDLE_FINISH_MS), now)).toBe(true);
    expect(isRoomIdle(new Date(now - ROOM_IDLE_FINISH_MS + 1), now)).toBe(false);
    expect(isRoomIdle(undefined, now)).toBe(false);
  });

  it('locks active-room and ready-lobby seats while allowing the current room at launch', async () => {
    const tx = makeTx();

    await expect(hasBattleLockedCopy(tx, ['copy-a'], 'room-own')).resolves.toBe(false);

    expect(tx.roomMember.findFirst).toHaveBeenCalledWith({
      where: {
        userCardId: { in: ['copy-a'] },
        roomId: { not: 'room-own' },
        OR: [
          { room: { status: 'ACTIVE', updatedAt: { gt: expect.any(Date) } } },
          { ready: true, room: { status: 'LOBBY' } },
        ],
      },
      select: { id: true },
    });
  });
  it('protects reference battle decks and group proposals, excluding the current match', async () => {
    const tx = makeTx();
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'reference-match' }]);
    await expect(hasBattleLockedCopy(tx, ['copy-a'], undefined, 'my-match')).resolves.toBe(true);
    const query = tx.$queryRaw.mock.calls[0]![0] as { text: string; values: unknown[] };
    expect(query.text).toContain('wiki_battles');
    expect(query.text).toContain('wiki_parties');
    expect(query.text).toContain('CURRENT_TIMESTAMP');
    expect(query.values).toContain('my-match');
  });
});
