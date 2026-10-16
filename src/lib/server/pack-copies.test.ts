import { describe, expect, it } from 'vitest';
import { planPackCopies } from './pack-copies';

describe('planPackCopies', () => {
  it('strips legacy Full Art on grants and retains shiny and unique owned IDs', () => {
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
