// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WikiBattleMatch } from '@/components/wiki-battle-match';
import { WikiBattleParty } from '@/components/wiki-battle-party';
import { readBattle, readParty, updateBattle, updateParty } from '@/lib/wiki-battle-client';
import {
  articleQuiz,
  publicBattle,
  publicParty,
  type BattleCard,
  type BattleState,
  type PartyState,
} from '@/lib/wiki-battle';

const notify = vi.hoisted(() => vi.fn());
vi.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { user: { id: 'b' } } }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/toast-provider', () => ({ useToast: () => ({ notify }) }));
vi.mock('@/components/owned-card-picker', () => ({ OwnedCardPicker: () => null }));
vi.mock('@/lib/wiki-battle-client', () => ({
  readBattle: vi.fn(),
  updateBattle: vi.fn(),
  readParty: vi.fn(),
  updateParty: vi.fn(),
}));
vi.mock('@/lib/use-visible-polling', async () => {
  const { useEffect } = await import('react');
  return {
    useVisiblePolling: (task: () => Promise<void>, _ms: number, enabled: boolean) => {
      useEffect(() => {
        if (enabled) void task();
      }, [task, enabled]);
    },
  };
});

const card: BattleCard = {
  id: 'article',
  copyId: 'copy',
  title: 'Earth',
  image: null,
  rarity: 'RARE',
  atk: 100,
  def: 200,
  snippet:
    'Earth is a terrestrial planet with extensive oceans and continents. Its atmosphere protects organisms from radiation. The surface supports diverse ecosystems.',
};
let state: BattleState;
let party: PartyState;
function matchView() {
  return {
    ...publicBattle(state),
    id: 'battle',
    status: 'active',
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    headToHead: [0, 0] as [number, number],
  };
}
function partyView() {
  return { ...publicParty(party, 'b'), code: 'ABC234', hostId: 'a', serverTime: Date.now() };
}

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    players: [
      { id: 'a', username: 'Alpha', deck: [card], hp: 200, maxHp: 200, used: [] },
      { id: 'b', username: 'Beta', deck: [], hp: 200, maxHp: 200, used: [] },
    ],
    turnUserId: 'a',
    quizzes: { copy: articleQuiz(card, () => 0.5) },
    pending: { cardId: 'copy', attackerId: 'a', answers: [] },
    history: [],
    winnerId: null,
    reason: null,
  };
  party = {
    players: [
      { id: 'a', username: 'Alpha', card: null, score: 0 },
      { id: 'b', username: 'Beta', card: null, score: 0 },
      { id: 'c', username: 'Gamma', card: null, score: 0 },
    ],
    questions: [{ card, proposedBy: 'Alpha', quiz: articleQuiz(card, () => 0.5)[0]! }],
    index: 0,
    phase: 'question',
    endsAt: Date.now() + 15000,
    answers: {},
    reveal: null,
  };
  vi.mocked(readBattle).mockImplementation(async () => matchView());
  vi.mocked(readParty).mockImplementation(async () => partyView());
});
afterEach(cleanup);

describe('battle player experience', () => {
  it('submits a defense on first click and reveals it without a submit-all step', async () => {
    vi.mocked(updateBattle).mockImplementation(async (_id, action) => {
      if (action.action === 'submit_single_answer')
        state.pending!.answers.push({
          questionId: action.questionId,
          submitted: action.answer,
          correctOption: state.quizzes.copy![0]!.answerIndex,
        });
      return matchView();
    });
    render(<WikiBattleMatch id="battle" />);
    const option = state.quizzes.copy![0]!.options[0];
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`A.*${option}`) }));
    await waitFor(() =>
      expect(updateBattle).toHaveBeenCalledWith('battle', {
        action: 'submit_single_answer',
        cardId: 'copy',
        questionId: state.quizzes.copy![0]!.id,
        answer: 0,
      }),
    );
    expect(await screen.findByRole('button', { name: 'Next question' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
    expect(screen.getByText('Question 2/3')).toBeTruthy();
    expect(updateBattle).toHaveBeenCalledTimes(1);
  });
  it('restores a saved defense on reload and prevents an attacker answering their own quiz', async () => {
    state.pending!.answers.push({
      questionId: state.quizzes.copy![0]!.id,
      submitted: 0,
      correctOption: 0,
    });
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByText('Question 2/3')).toBeTruthy();
    cleanup();
    state.pending!.attackerId = 'b';
    state.players[1].deck = [card];
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByText('Live: Alpha is answering')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: new RegExp(`A.*${state.quizzes.copy![0]!.options[0]}`) })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(updateBattle).not.toHaveBeenCalled();
  });
  it('saves one group choice immediately and disables replacing a persisted choice', async () => {
    vi.mocked(updateParty).mockImplementation(async (_code, action) => {
      if (action.action === 'answer') party.answers.b = action.answer;
      return partyView();
    });
    render(<WikiBattleParty code="ABC234" />);
    const option = party.questions[0]!.quiz.options[0];
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`A.*${option}`) }));
    await waitFor(() =>
      expect(updateParty).toHaveBeenCalledWith('ABC234', { action: 'answer', index: 0, answer: 0 }),
    );
    await screen.findByText(/Answer saved/);
    expect(
      screen.getByRole('button', { name: new RegExp(`A.*${option}`) }).hasAttribute('disabled'),
    ).toBe(true);
    cleanup();
    render(<WikiBattleParty code="ABC234" />);
    await screen.findByText(/Answer saved/);
    expect(updateParty).toHaveBeenCalledTimes(1);
  });
});
