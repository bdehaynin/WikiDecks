// @vitest-environment jsdom
import type { BattleQuizQuestion } from '@/lib/battles';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WikiBattleMatch } from '@/components/wiki-battle-match';
import { WikiBattleParty } from '@/components/wiki-battle-party';
import {
  getMyGuild,
  listAllFriends,
  listFriends,
  postGuildMessage,
  sendDirectMessage,
  sendFriendRequest,
} from '@/lib/api-client';
import {
  playPartyAgain,
  readBattle,
  readParty,
  updateBattle,
  updateParty,
} from '@/lib/wiki-battle-client';
import {
  publicBattle,
  publicParty,
  type BattleCard,
  type BattleState,
  type PartyState,
  PARTY_GRACE_MS,
} from '@/lib/wiki-battle';

const notify = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ guest: false }));
vi.mock('next-auth/react', () => ({
  useSession: () =>
    session.guest
      ? { status: 'unauthenticated', data: null }
      : { status: 'authenticated', data: { user: { id: 'b' } } },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/toast-provider', () => ({ useToast: () => ({ notify }) }));
vi.mock('@/components/owned-card-picker', () => ({ OwnedCardPicker: () => <div role="dialog" /> }));
vi.mock('@/lib/wiki-battle-client', () => ({
  readBattle: vi.fn(),
  updateBattle: vi.fn(),
  readParty: vi.fn(),
  updateParty: vi.fn(),
  playPartyAgain: vi.fn(),
}));
vi.mock('@/lib/api-client', async (original) => ({
  ...(await original<object>()),
  listFriends: vi.fn(async () => {
    throw new Error('offline');
  }),
  listAllFriends: vi.fn(),
  getMyGuild: vi.fn(async () => ({ guild: null })),
  postGuildMessage: vi.fn(),
  sendDirectMessage: vi.fn(),
  sendFriendRequest: vi.fn(),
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

/** Three questions of the kind the game builds itself. */
const built: BattleQuizQuestion[] = [0, 1, 2].map((n) => ({
  id: `article-${n}`,
  prompt: `What is Earth, take ${n}?`,
  options: ['Terrestrial planet', 'Moon of Mars', 'Dwarf star', 'Gas giant'],
  answerIndex: 0,
  explanation: 'Earth is a terrestrial planet.',
}));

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
    serverTime: Date.now(),
  };
}
function partyView() {
  return {
    ...publicParty(party, 'b'),
    code: 'ABC234',
    hostId: 'a',
    hostAway: false,
    serverTime: Date.now(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    players: [
      { id: 'a', username: 'Alpha', deck: [card], hp: 200, maxHp: 200, used: [] },
      { id: 'b', username: 'Beta', deck: [], hp: 200, maxHp: 200, used: [] },
    ],
    turnUserId: 'a',
    quizzes: { copy: structuredClone(built) },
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
    questions: [{ card, proposedBy: 'Alpha', quiz: built[0]! }],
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
  it('celebrates a finished battle with highlights and a rematch', async () => {
    state.pending = null;
    state.players[0].used = ['copy'];
    state.history = [
      {
        attackerId: 'a',
        defenderId: 'b',
        card,
        correct: 1,
        total: 3,
        damage: 150,
        hpBefore: 200,
        hpAfter: 50,
        review: [
          { prompt: 'Q1', answer: 'A', chosen: 'A', correct: true },
          { prompt: 'Q2', answer: 'B', chosen: 'C', correct: false },
          { prompt: 'Q3', answer: 'D', chosen: 'E', correct: false },
        ],
      },
    ];
    state.players[1].hp = 50;
    state.winnerId = 'a';
    state.reason = 'hp';
    vi.mocked(readBattle).mockImplementation(async () => ({ ...matchView(), status: 'completed' }));
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByRole('heading', { name: 'Highlights' })).toBeTruthy();
    expect(screen.getByText('Decisive card')).toBeTruthy();
    expect(screen.getByText('1 right answer')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rematch' })).toBeTruthy();
  });

  it('offers to befriend the opponent once the battle is over, unless the game runs them', async () => {
    vi.mocked(listFriends).mockResolvedValue({
      friends: [],
      incoming: [],
      outgoing: [],
      nextCursors: { friends: null, incoming: null, outgoing: null },
    } as unknown as Awaited<ReturnType<typeof listFriends>>);
    const over = async () => ({ ...matchView(), status: 'completed' as const });
    state.winnerId = 'b';
    state.reason = 'ko';
    vi.mocked(readBattle).mockImplementation(over);
    const { unmount } = render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByRole('button', { name: 'Add friend: Alpha' })).toBeTruthy();
    unmount();

    vi.mocked(listFriends).mockClear();
    state.players[0].isBot = true;
    render(<WikiBattleMatch id="battle" />);
    await screen.findByRole('heading', { name: 'Victory!' });
    expect(listFriends).not.toHaveBeenCalled();
  });

  it('shows only what the player earned after beating a player run by the game', async () => {
    state.players[0].isBot = true;
    state.winnerId = 'b';
    state.reason = 'ko';
    vi.mocked(readBattle).mockImplementation(async () => ({ ...matchView(), status: 'completed' }));
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByRole('heading', { name: 'Victory!' })).toBeTruthy();
    expect(screen.getAllByText(/^\+\d+ WikiCoins$/)).toHaveLength(1);
    expect(screen.queryByText('+0 WikiCoins')).toBeNull();
    expect(screen.queryByText(/0 perfect defenses/)).toBeNull();
  });

  it('shows each question only once it is opened, saves the first click, and offers the next', async () => {
    vi.mocked(updateBattle).mockImplementation(async (_id, action) => {
      if (action.action === 'open_question') state.pending!.openedAt ??= Date.now();
      if (action.action === 'submit_single_answer') {
        state.pending!.answers.push({
          questionId: action.questionId,
          submitted: action.answer,
          correctOption: state.quizzes.copy![state.pending!.answers.length]!.answerIndex,
        });
        state.pending!.openedAt = null;
      }
      return matchView();
    });
    render(<WikiBattleMatch id="battle" />);
    const first = state.quizzes.copy![0]!;
    fireEvent.click(await screen.findByRole('button', { name: 'Start defending' }));
    expect(screen.queryByText(first.prompt)).toBeNull();
    await waitFor(() =>
      expect(updateBattle).toHaveBeenCalledWith('battle', {
        action: 'open_question',
        cardId: 'copy',
      }),
    );
    expect(await screen.findByText(first.prompt)).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toBe('20s');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`A.*${first.options[0]}`) }));
    await waitFor(() =>
      expect(updateBattle).toHaveBeenCalledWith('battle', {
        action: 'submit_single_answer',
        cardId: 'copy',
        questionId: first.id,
        answer: 0,
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Next question' }));
    expect(await screen.findByText('Question 2/3')).toBeTruthy();
    expect(screen.getByText(state.quizzes.copy![1]!.prompt)).toBeTruthy();
    expect(updateBattle).toHaveBeenCalledTimes(3);
  });
  it('keeps the last answer on screen for a moment before the result', async () => {
    const quiz = state.quizzes.copy!;
    quiz.length = 1;
    const only = quiz[0]!;
    state.pending!.openedAt = Date.now();
    let status = 'active';
    vi.mocked(readBattle).mockImplementation(async () => ({ ...matchView(), status }));
    vi.mocked(updateBattle).mockImplementation(async () => {
      state.history.push({
        attackerId: 'a',
        defenderId: 'b',
        card,
        correct: 0,
        total: 1,
        damage: 200,
        hpBefore: 200,
        hpAfter: 0,
        review: [
          {
            prompt: only.prompt,
            answer: only.options[only.answerIndex]!,
            chosen: only.options[(only.answerIndex + 1) % 4]!,
            correct: false,
          },
        ],
      });
      state.pending = null;
      state.winnerId = 'a';
      state.reason = 'ko';
      status = 'completed';
      return { ...matchView(), status };
    });
    render(<WikiBattleMatch id="battle" />);
    fireEvent.click(await screen.findByRole('button', { name: /^A\. / }));
    expect(await screen.findByText('Incorrect')).toBeTruthy();
    expect(screen.getByText(only.prompt)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Defeat' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next question' })).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Defeat' }, { timeout: 4000 })).toBeTruthy();
  });
  it('says who attacked when the first attack was never answered', async () => {
    state.history = [];
    state.pending = null;
    state.winnerId = 'a';
    state.reason = 'timeout';
    state.players[0]!.isBot = true;
    vi.mocked(readBattle).mockImplementation(async () => ({
      ...matchView(),
      status: 'completed',
    }));
    render(<WikiBattleMatch id="battle" />);
    expect(
      await screen.findByText(/Alpha attacked and you didn't answer within 24 hours\./),
    ).toBeTruthy();
    expect(screen.getByText('No coins or rating change.')).toBeTruthy();
    expect(screen.queryByText('+0 WikiCoins')).toBeNull();
    expect(screen.queryByText(/200 \/ 200/)).toBeNull();
  });
  it("shows the answer's explanation once it has been answered", async () => {
    state.quizzes.copy![0]!.explanation = 'Fun fact from the article.';
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByRole('button', { name: 'Start defending' })).toBeTruthy();
    expect(screen.queryByText('Fun fact from the article.')).toBeNull();
    cleanup();
    state.pending!.answers.push({
      questionId: state.quizzes.copy![0]!.id,
      submitted: 1,
      correctOption: 0,
    });
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByText('Fun fact from the article.')).toBeTruthy();
  });
  it('records a miss once when the clock runs out', async () => {
    state.pending!.openedAt = Date.now() - 21_000;
    vi.mocked(updateBattle).mockImplementation(async () => matchView());
    render(<WikiBattleMatch id="battle" />);
    await waitFor(() =>
      expect(updateBattle).toHaveBeenCalledWith('battle', {
        action: 'submit_single_answer',
        cardId: 'copy',
        questionId: state.quizzes.copy![0]!.id,
        answer: -1,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(updateBattle).toHaveBeenCalledTimes(1);
  });
  it('restores a saved defense on reload and prevents an attacker answering their own quiz', async () => {
    state.pending!.answers.push({
      questionId: state.quizzes.copy![0]!.id,
      submitted: 0,
      correctOption: 0,
    });
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByText('Question 1/3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next question' })).toBeTruthy();
    cleanup();
    state.pending!.attackerId = 'b';
    state.pending!.openedAt = Date.now();
    state.players[1].deck = [card];
    render(<WikiBattleMatch id="battle" />);
    expect(await screen.findByText('Live: Alpha is answering')).toBeTruthy();
    expect(
      screen
        .getByRole('button', { name: new RegExp(`A.*${state.quizzes.copy![1]!.options[0]}`) })
        .hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.queryByRole('button', { name: 'Next question' })).toBeNull();
    expect(updateBattle).not.toHaveBeenCalled();
  });
  it('saves one group choice immediately and disables replacing a persisted choice', async () => {
    vi.mocked(updateParty).mockImplementation(async (_code, action) => {
      if (action.action === 'answer') party.answers.b = action.answer;
      return partyView();
    });
    render(<WikiBattleParty code="ABC234" />);
    const option = party.questions[0]!.quiz.options[0];
    const button = await screen.findByRole('button', { name: new RegExp(`A.*${option}`) });
    // The answers unlock once the clock has read the time left.
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button);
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
  it('lets players react to the answer, each one beside their name', async () => {
    party.phase = 'reveal';
    party.endsAt = Date.now() + 5000;
    party.reveal = { correctOption: 0, counts: [0, 0, 0, 0], answeredTotal: 0, points: 0 };
    party.reactions = { [party.players[0]!.id]: 0 };
    vi.mocked(updateParty).mockImplementation(async (_code, action) => {
      if (action.action === 'react') party.reactions = { ...party.reactions, b: action.reaction };
      return partyView();
    });
    render(<WikiBattleParty code="ABC234" />);
    const laugh = await screen.findByRole('button', { name: 'Laugh, 1' });
    expect(screen.getAllByRole('img', { name: 'Laugh' })).toHaveLength(1);
    fireEvent.click(laugh);
    expect(updateParty).toHaveBeenCalledWith('ABC234', { action: 'react', index: 0, reaction: 0 });
    // Shown as sent at once, then beside your own name too.
    const pressed = screen.getByRole('button', { name: 'Laugh, 2' });
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(pressed);
    await waitFor(() => expect(screen.getAllByRole('img', { name: 'Laugh' })).toHaveLength(2));
    expect(updateParty).toHaveBeenCalledTimes(1);
  });
  it('asks for the result right when the question closes, without waiting for the next poll', async () => {
    const draw = vi.spyOn(Math, 'random').mockReturnValue(0);
    // Closes 0.3 s from now, its time for late answers included; the next poll is 2 s away.
    party.endsAt = Date.now() + 300 - PARTY_GRACE_MS;
    const asked = Date.now();
    render(<WikiBattleParty code="ABC234" />);
    await waitFor(() => expect(readParty).toHaveBeenCalledTimes(2));
    expect(Date.now() - asked).toBeGreaterThanOrEqual(390);
    expect(Date.now() - asked).toBeLessThan(1900);
    draw.mockRestore();
  });
  it('sends friends a link to the group, and only while they can still join', async () => {
    party.phase = 'lobby';
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { unmount } = render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share the link' }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/battle/group/ABC234`),
    );
    unmount();
    party.phase = 'question';
    render(<WikiBattleParty code="ABC234" />);
    await screen.findByText(/Question 1\/1/);
    expect(screen.queryByRole('button', { name: 'Share the link' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Invite friends' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
  });
  it('shows the link as a code to scan, and puts it away when the game starts', async () => {
    party.phase = 'lobby';
    const hosting = () => ({ ...partyView(), hostId: 'b' });
    vi.mocked(readParty).mockImplementation(async () => hosting());
    vi.mocked(updateParty).mockImplementation(async () => {
      party.phase = 'question';
      return hosting();
    });
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'QR code' }));
    const dialog = await screen.findByRole('dialog', { name: 'Scan to join' });
    const link = `${window.location.origin}/battle/group/ABC234`;
    expect(dialog.querySelector(`[aria-label="QR code for ${link}"]`)).not.toBeNull();
    expect(dialog.textContent).toContain('ABC234');
    fireEvent.click(screen.getByText('Start game'));
    await screen.findByText(/Question 1\/1/);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('lets the host choose how many questions to play, and nobody else', async () => {
    party.phase = 'lobby';
    let hostId = 'a';
    vi.mocked(readParty).mockImplementation(async () => ({ ...partyView(), hostId, length: 10 }));
    const guest = render(<WikiBattleParty code="ABC234" />);
    await screen.findByText('Waiting room');
    expect(screen.queryByRole('radiogroup')).toBeNull();
    guest.unmount();

    hostId = 'b';
    render(<WikiBattleParty code="ABC234" />);
    // What the group played last stands until the host picks another.
    expect(await screen.findByRole('radio', { name: '10', checked: true })).not.toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '5' }));
    fireEvent.click(screen.getByText('Start game'));
    await waitFor(() =>
      expect(updateParty).toHaveBeenCalledWith('ABC234', { action: 'start', length: 5 }),
    );
  });
  it('invites friends by message, once each, and lets you try again after a refusal', async () => {
    party.phase = 'lobby';
    vi.mocked(listAllFriends).mockResolvedValue(
      ['a', 'd', 'e'].map((id) => ({
        friendshipId: id,
        userId: id,
        username: { a: 'Alpha', d: 'Delta', e: 'Echo' }[id],
      })) as Awaited<ReturnType<typeof listAllFriends>>,
    );
    vi.mocked(sendDirectMessage).mockRejectedValueOnce(new Error('Wait a moment.'));
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite friends' }));
    const dialog = await screen.findByRole('dialog');
    const row = (name: RegExp) => within(dialog).getByRole<HTMLButtonElement>('button', { name });
    await within(dialog).findByText('Delta');
    expect(row(/Alpha.*Here/).disabled).toBe(true);
    fireEvent.click(row(/Delta/));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Wait a moment.'));
    expect(row(/Delta/).disabled).toBe(false);
    fireEvent.click(row(/Delta/));
    expect(row(/Delta.*Invited/).disabled).toBe(true);
    expect(sendDirectMessage).toHaveBeenLastCalledWith(
      'd',
      `${window.location.origin}/battle/group/ABC234`,
    );
    expect(row(/Echo/).disabled).toBe(false);
  });
  it('invites the whole guild in its chat, unless the player is alone in it', async () => {
    party.phase = 'lobby';
    vi.mocked(listAllFriends).mockResolvedValue([]);
    const guildOf = (playerCount: number) =>
      vi.mocked(getMyGuild).mockResolvedValueOnce({
        guild: { id: 'g1', name: 'The Foxes', memberCount: 9, playerCount },
      } as Awaited<ReturnType<typeof getMyGuild>>);
    guildOf(3);
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invite friends' }));
    const guild = await screen.findByRole<HTMLButtonElement>('button', { name: /The Foxes/ });
    fireEvent.click(guild);
    expect(postGuildMessage).toHaveBeenCalledExactlyOnceWith(
      'g1',
      `${window.location.origin}/battle/group/ABC234`,
    );
    expect(guild.disabled).toBe(true);
    expect(guild.textContent).toContain('Invited');
    // Opened again in a guild of one: nobody would read it.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    guildOf(1);
    fireEvent.click(screen.getByRole('button', { name: 'Invite friends' }));
    await screen.findByText('No friends yet.');
    expect(screen.queryByRole('button', { name: /The Foxes/ })).toBeNull();
  });
  it('ends a group game on your own result', async () => {
    party.phase = 'finished';
    render(<WikiBattleParty code="ABC234" />);
    await screen.findByText(/^(You won!|You tied|Nobody scored|You finished \d)/);
    expect(screen.queryByText(/Your place: #/)).toBeNull();
    // An old game has none to tell.
    expect(screen.queryByText('Highlights')).toBeNull();
  });
  it('tells the highlights of a group game, and how many knew each answer', async () => {
    party.phase = 'finished';
    party.questions[0]!.right = 1;
    party.tallies = {
      a: { right: 1, run: 1, best: 4, alone: 1, ms: 3000 },
      b: { right: 0, run: 0, best: 0, alone: 0, ms: 0 },
    };
    render(<WikiBattleParty code="ABC234" />);
    const list = (await screen.findByText('Highlights')).parentElement!;
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Best streakAlpha4 right in a row',
      'Lone expertAlphaThe only one to know an answer',
      `Toughest question${card.title}Only 1 of 3 knew it`,
    ]);
    expect(screen.getByText('1 of 3 knew it')).toBeTruthy();
  });
  it('shares your result without giving an answer away', async () => {
    const copy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: copy },
      configurable: true,
    });
    party.phase = 'finished';
    party.players.find((p) => p.id === 'b')!.score = 30;
    party.questions[0]!.right = 1;
    party.tallies = { b: { right: 1, run: 1, best: 1, alone: 1, ms: 3000, marks: 'y' } };
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share my result' }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith('Result copied. Paste it to your friends.', 'success'),
    );
    expect(copy).toHaveBeenCalledWith(
      `I came first of 3 players in a group battle on WikiDecks!\n🟩\n${window.location.origin}`,
    );
    expect(screen.getByText('Only you knew it')).toBeTruthy();
  });
  it('offers to befriend the players you do not know yet, once the game is over', async () => {
    vi.mocked(listFriends).mockResolvedValue({
      friends: [{ userId: 'a' }],
      incoming: [],
      outgoing: [],
      nextCursors: { friends: null, incoming: null, outgoing: null },
    } as unknown as Awaited<ReturnType<typeof listFriends>>);
    vi.mocked(sendFriendRequest).mockResolvedValue({ friendshipId: 'f', status: 'PENDING' });
    const { unmount } = render(<WikiBattleParty code="ABC234" />);
    await screen.findByText('Gamma');
    expect(listFriends).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Gamma' })).toBeNull();
    unmount();
    party.phase = 'finished';
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add friend: Gamma' }));
    expect(
      await screen.findByRole<HTMLButtonElement>('button', { name: 'Request sent: Gamma' }),
    ).toHaveProperty('disabled', true);
    expect(sendFriendRequest).toHaveBeenCalledWith('c');
    expect(screen.queryByRole('button', { name: /Alpha|Beta/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Gamma' }).getAttribute('href')).toBe(
      '/profile?userId=c',
    );
  });
  it('keeps the group together for another game', async () => {
    party.phase = 'finished';
    vi.mocked(playPartyAgain).mockRejectedValueOnce(new Error('Try again.'));
    vi.mocked(playPartyAgain).mockResolvedValue({ code: 'NEXT22' });
    const { unmount } = render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Play again' }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('Try again.'));
    fireEvent.click(screen.getByRole('button', { name: 'Play again' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/battle/group/NEXT22'));
    unmount();
    vi.mocked(readParty).mockImplementation(async () => ({
      ...partyView(),
      next: { code: 'NEXT22', by: 'Ada' },
    }));
    render(<WikiBattleParty code="ABC234" />);
    await screen.findByRole('button', { name: "Join Ada's next game" });
  });
  it('lets a player who came too late wait for the next game, and join it', async () => {
    const outside = () => {
      const { question: _, ...view } = partyView();
      const players = view.players.filter((p) => p.id !== 'b');
      return { ...view, question: null, players, ranking: players.map((p) => ({ ...p, rank: 1 })) };
    };
    party.phase = 'question';
    vi.mocked(readParty).mockImplementation(async () => outside() as never);
    const first = render(<WikiBattleParty code="ABC234" />);
    await screen.findByText(/Question 1 of 1. Stay here to join the next game./);
    first.unmount();
    party.phase = 'finished';
    const second = render(<WikiBattleParty code="ABC234" />);
    await screen.findByText('If they play again, you can join them from here.');
    expect(screen.queryByRole('button', { name: /next game|Play again/ })).toBeNull();
    second.unmount();
    vi.mocked(readParty).mockImplementation(
      async () => ({ ...outside(), next: { code: 'NEXT22', by: 'Ada' } }) as never,
    );
    vi.mocked(updateParty).mockRejectedValueOnce(new Error('This group is full.'));
    vi.mocked(updateParty).mockResolvedValueOnce(partyView() as never);
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: "Join Ada's next game" }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith('This group is full.'));
    push.mockClear();
    fireEvent.click(screen.getByRole('button', { name: "Join Ada's next game" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/battle/group/NEXT22'));
    expect(updateParty).toHaveBeenLastCalledWith('NEXT22', { action: 'join' });
  });
  describe('opened without an account', () => {
    const anna = { id: 'guest-1', username: 'Anna (guest)', card: null, score: 0 };
    const asGuest = (seated: boolean) => {
      const view = partyView();
      const players = [...view.players.filter((p) => p.id !== 'b'), ...(seated ? [anna] : [])];
      return {
        ...view,
        you: seated ? anna.id : 'guest-visitor',
        players,
        ranking: players.map((p) => ({ ...p, rank: 1 })),
        question: seated ? view.question : null,
      } as never;
    };
    beforeEach(() => void (session.guest = true));
    afterEach(() => void (session.guest = false));

    it('asks for a name, and nothing else, to join', async () => {
      party.phase = 'lobby';
      vi.mocked(readParty).mockImplementation(async () => asGuest(false));
      vi.mocked(updateParty).mockImplementation(async () => asGuest(true));
      render(<WikiBattleParty code="ABC234" />);
      const name = await screen.findByLabelText('Your name');
      vi.mocked(updateParty).mockClear();
      fireEvent.change(name, { target: { value: 'A' } });
      fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
      expect(screen.getByRole('alert').textContent).toContain('3 to 24');
      expect(updateParty).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toContain(
        encodeURIComponent('/battle/group/ABC234'),
      );
      fireEvent.change(name, { target: { value: ' Anna ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
      expect(updateParty).toHaveBeenCalledExactlyOnceWith('ABC234', {
        action: 'join',
        name: 'Anna',
      });
      await screen.findByText(/\(you\)/);
      // What needs cards or friends is not offered.
      expect(screen.queryByRole('button', { name: /Propose|Invite|Start|Remove/ })).toBeNull();
      expect(screen.queryByRole('link', { name: /battles/ })).toBeNull();
    });

    it('lets them answer', async () => {
      party.phase = 'question';
      vi.mocked(readParty).mockImplementation(async () => asGuest(true));
      vi.mocked(updateParty).mockImplementation(async () => asGuest(true));
      render(<WikiBattleParty code="ABC234" />);
      await screen.findByText(/Question 1\/1/);
      vi.mocked(updateParty).mockClear();
      const option = party.questions[0]!.quiz.options[0];
      const button = screen.getByRole('button', { name: new RegExp(`A.*${option}`) });
      await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
      fireEvent.click(button);
      expect(updateParty).toHaveBeenCalledWith('ABC234', expect.objectContaining({ index: 0 }));
    });

    it('ends on a free pack, then on the next game once a player opens it', async () => {
      party.phase = 'finished';
      vi.mocked(listFriends).mockClear();
      vi.mocked(readParty).mockImplementation(async () => asGuest(true));
      const { unmount } = render(<WikiBattleParty code="ABC234" />);
      const pack = await screen.findByRole('link', { name: 'Open a free pack' });
      expect(pack.getAttribute('href')).toBe('/first-pack');
      expect(screen.queryByRole('button', { name: /Play again|Add friend/ })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Gamma' })).toBeNull();
      expect(listFriends).not.toHaveBeenCalled();
      unmount();
      vi.mocked(readParty).mockImplementation(
        async () =>
          ({ ...(asGuest(true) as object), next: { code: 'NEXT22', by: 'Ada' } }) as never,
      );
      vi.mocked(updateParty).mockResolvedValueOnce(asGuest(true));
      push.mockClear();
      render(<WikiBattleParty code="ABC234" />);
      fireEvent.click(await screen.findByRole('button', { name: "Join Ada's next game" }));
      await waitFor(() => expect(push).toHaveBeenCalledWith('/battle/group/NEXT22'));
      expect(updateParty).toHaveBeenLastCalledWith('NEXT22', { action: 'join', name: 'Anna' });
    });

    it('is told apart from players, who cannot befriend them', async () => {
      session.guest = false;
      party.phase = 'finished';
      vi.mocked(readParty).mockImplementation(async () => {
        const view = partyView();
        return { ...view, ranking: [...view.ranking, { ...anna, rank: 3 }] } as never;
      });
      render(<WikiBattleParty code="ABC234" />);
      await screen.findByText('Anna (guest)');
      expect(screen.queryByRole('link', { name: 'Anna (guest)' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add friend: Anna (guest)' })).toBeNull();
    });
  });
  it('lets the host remove a player from the waiting room, after asking', async () => {
    party.phase = 'lobby';
    const { unmount } = render(<WikiBattleParty code="ABC234" />);
    await screen.findByText('Gamma');
    // Beta is not the host.
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    unmount();
    const hosting = () => ({ ...partyView(), hostId: 'b' });
    vi.mocked(readParty).mockImplementation(async () => hosting());
    vi.mocked(updateParty).mockImplementation(async () => {
      party.players = party.players.filter((p) => p.id !== 'c');
      return hosting();
    });
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Gamma' }));
    expect(screen.queryByRole('button', { name: 'Remove Beta' })).toBeNull();
    expect(updateParty).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(screen.queryByText('Gamma')).toBeNull());
    expect(updateParty).toHaveBeenCalledWith('ABC234', { action: 'remove', playerId: 'c' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('tells a removed player so, with no way back in', async () => {
    party.phase = 'lobby';
    party.players = party.players.filter((p) => p.id !== 'b');
    party.removed = ['b'];
    render(<WikiBattleParty code="ABC234" />);
    await screen.findByText('The host removed you from this group.');
    expect(screen.queryByRole('button', { name: 'Join group' })).toBeNull();
    expect(screen.queryByText('Waiting room')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull();
  });
  it('closes the card chooser when the group game starts, so the timed question is in view', async () => {
    party.phase = 'lobby';
    const hosting = () => ({ ...partyView(), hostId: 'b' });
    vi.mocked(readParty).mockImplementation(async () => hosting());
    vi.mocked(updateParty).mockImplementation(async () => {
      party.phase = 'question';
      return hosting();
    });
    render(<WikiBattleParty code="ABC234" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Propose a card' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByText('Start game'));
    await screen.findByText(/Question 1\/1/);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
