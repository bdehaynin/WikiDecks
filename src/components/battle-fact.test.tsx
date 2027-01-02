// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { BattleRecap, FactExplanation } from '@/components/battle-fact';

afterEach(cleanup);

const card = { copyId: 'c1', title: 'Earth', wikiTitle: 'Earth' };

describe('FactExplanation', () => {
  it('shows the explanation and links to the answer in the article', () => {
    render(<FactExplanation card={card} answer="third planet" explanation="Earth orbits third." />);
    expect(screen.getByText('Earth orbits third.')).toBeTruthy();
    const link = screen.getByRole('link', { name: /Read about it on Wikipedia/ });
    expect(link.getAttribute('href')).toBe(
      'https://en.wikipedia.org/wiki/Earth#:~:text=third%20planet',
    );
    expect(link.getAttribute('target')).toBe('_blank');
  });
});

describe('BattleRecap', () => {
  const turn = {
    attackerId: 'a',
    defenderId: 'b',
    card,
    correct: 1,
    total: 2,
    damage: 100,
    hpBefore: 1000,
    hpAfter: 900,
  };
  const players = [
    { id: 'a', username: 'Alpha' },
    { id: 'b', username: 'Beta' },
  ];

  it('lists every reviewed question with its answer and a link', () => {
    render(
      <BattleRecap
        players={players}
        history={[
          {
            ...turn,
            review: [
              { prompt: 'Which planet?', answer: 'third', chosen: 'third', correct: true },
              {
                prompt: 'Which year?',
                answer: '1969',
                chosen: null,
                correct: false,
                explanation: 'The landing was in 1969.',
              },
            ],
          },
        ]}
      />,
    );
    expect(screen.getByText('Earth · Beta defended')).toBeTruthy();
    expect(screen.getByText('Which planet?')).toBeTruthy();
    expect(screen.getByText(/no answer in time/)).toBeTruthy();
    expect(screen.getByText('The landing was in 1969.')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Read about it on Wikipedia/ })).toHaveLength(2);
  });

  it('calls the player who reads it "you"', () => {
    const review = [{ prompt: 'Which planet?', answer: 'third', chosen: 'third', correct: true }];
    render(<BattleRecap players={players} userId="b" history={[{ ...turn, review }]} />);
    expect(screen.getByText('Earth · you defended')).toBeTruthy();
  });

  it('renders nothing for battles stored before recaps existed', () => {
    const { container } = render(<BattleRecap players={players} history={[turn]} />);
    expect(container.innerHTML).toBe('');
  });
});
