import { describe, expect, it, vi } from 'vitest';
import { markFirstPulls, planPackCopies } from './pack-copies';

describe('planPackCopies', () => {
  it('keeps different treatments and unique owned IDs for duplicate article pulls', () => {
    const plan = planPackCopies(
      'owner',
      [{ id: 'same' }, { id: 'same' }],
      [
        { isFullArt: true, isShiny: false },
        { isFullArt: false, isShiny: true },
      ],
    );
    expect(plan.cards[0]!.userCardId).not.toBe(plan.cards[1]!.userCardId);
    expect(plan.data[0]).toMatchObject({
      id: plan.cards[0]!.userCardId,
      userId: 'owner',
      cardId: 'same',
      isFullArt: false,
      isShiny: false,
    });
    expect(plan.data[1]).toMatchObject({
      id: plan.cards[1]!.userCardId,
      userId: 'owner',
      cardId: 'same',
      isFullArt: false,
      isShiny: true,
    });
  });
});

describe('markFirstPulls', () => {
  it('records only un-attributed articles in one atomic update', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = { card: { updateMany } } as never;
    const timestamp = new Date('2026-10-21T12:00:00.000Z');

    await markFirstPulls(
      tx,
      'player-1',
      [{ id: 'card-1' }, { id: 'card-1' }, { id: 'card-2' }],
      timestamp,
    );

    expect(updateMany).toHaveBeenCalledOnce();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['card-1', 'card-2'] }, firstPulledByUserId: null },
      data: { firstPulledByUserId: 'player-1', firstPulledAt: timestamp },
    });
  });
});
