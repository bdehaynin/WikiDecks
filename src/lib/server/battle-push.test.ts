import { describe, expect, it } from 'vitest';

import { battlePushText } from './battle-push';

const text = (action: string, status: string, yourTurn = false) =>
  Object.values(battlePushText({ action, status, rival: 'Lumen', yourTurn })).join(' | ');

describe('battlePushText', () => {
  it('names the opponent and what to do next', () => {
    expect(text('accept', 'deck_selection')).toBe(
      'Lumen accepted your challenge | Choose your deck to start the battle.',
    );
    expect(text('submit_deck', 'active', true)).toBe(
      'Your battle against Lumen has started | You attack first. Pick a card.',
    );
    expect(text('submit_deck', 'active')).toBe(
      'Your battle against Lumen has started | Lumen attacks first.',
    );
    expect(text('submit_attack', 'active')).toBe('Lumen attacked you | Answer the quiz to defend.');
    expect(text('submit_single_answer', 'active', true)).toBe(
      'Your turn against Lumen | Pick a card to attack with.',
    );
    expect(text('submit_single_answer', 'active')).toBe(
      "Lumen answered your attack | It's their turn to attack now.",
    );
  });

  it('leaves the result to the battle page', () => {
    for (const action of ['forfeit', 'submit_single_answer', 'submit_attack']) {
      expect(text(action, 'completed')).toBe(
        'Your battle against Lumen is over | Open it to see the result and the rewards.',
      );
    }
  });
});
