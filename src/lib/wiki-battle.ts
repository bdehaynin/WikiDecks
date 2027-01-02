import type { AvatarCardView } from '@/lib/avatar';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { evaluateTacticalEnd, tacticalDamage, type BattleQuizQuestion } from '@/lib/battles';
import type { RarityTier } from '@/lib/scoring';
import type { BattleRatingResult } from './battle-rating';
import { REDUCED_BATTLE_SHARE } from './fair-play';
import { trendingBonus } from './trending';

export const PARTY_MIN = 3;
export const PARTY_MAX = 300;
export const PARTY_QUESTIONS = 15;
/** How many questions the host can ask for, the usual number last. */
export const PARTY_LENGTHS: readonly number[] = [5, 10, PARTY_QUESTIONS];
/** Built questions of one kind a game of this length takes before it looks for another kind. */
export const partySameKind = (length: number) => Math.max(1, Math.round(length / 5));
/** What players can send each other while an answer is shown: the emoji and its name. */
export const PARTY_REACTIONS = [
  ['😂', 'Laugh'],
  ['😮', 'Surprise'],
  ['👏', 'Applause'],
  ['🔥', 'Fire'],
  ['😭', 'Tears'],
] as const;
/** In a larger crowd nobody could follow them, and each one is a write to the same game. */
export const PARTY_REACTIONS_MAX_PLAYERS = 30;
export const QUESTION_MS = 15_000;
/** Long enough to read the answer's explanation before the next question. */
export const REVEAL_MS = 6_000;
/** An answer tapped on the last second still arrives: the clock shows 0 meanwhile. */
export const PARTY_GRACE_MS = 1_500;
export const BATTLE_EXPIRY_MS = 24 * 60 * 60 * 1000;
/**
 * Time a player has for each move in a 1v1 battle: accepting, locking a
 * deck, attacking, or starting to defend. The clock restarts whenever the
 * move passes to the other player. The player who lets it run out loses
 * (see `settleTurnTimeout`).
 */
export const TURN_MS = 24 * 60 * 60 * 1000;
/**
 * Time a defender has for each question once it is on screen. Questions are
 * sent one at a time and only when the defender opens them, so the answer
 * can't be looked up on Wikipedia first.
 */
export const DEFENSE_QUESTION_MS = 20_000;
/** Network slack the server allows past the visible clock. */
export const DEFENSE_GRACE_MS = 2_000;
/** Stored as the answer when the clock runs out; never a real option. */
export const TIMED_OUT = -1;
/** A deck is three cards about three different articles. */
export const BATTLE_DECK_CARDS = 3;
/** Shown when a player tries to start a battle without a playable deck. */
export const NEED_CARDS_MESSAGE =
  'You need three free cards about three different articles to battle. Open a pack to get more.';
/** Locks that keep a copy out of a new battle deck (a pending trade does not). */
export const BATTLE_UNAVAILABLE_LOCKS: readonly string[] = [
  'Auction',
  'Active battle',
  'Battle room',
  'Group battle',
];
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export interface BattleCard {
  isSensitive?: boolean;
  /** Like `snippet`, they can answer a question (a birth year, a country): never sent. */
  categories?: string[];
  copyId: string;
  id: string;
  title: string;
  /** Canonical Wikipedia title for links; battles stored before it fall back to `title`. */
  wikiTitle?: string;
  image: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  snippet: string;
  /** Wikipedia's short description. Like `snippet`, it would answer a question: never sent. */
  description?: string;
  /** The article was among Wikipedia's most read when the deck locked. */
  trending?: boolean;
}

export interface Fighter {
  id: string;
  username: string;
  /** True for a player run by the game; refreshed from the account on each view. */
  isBot?: boolean;
  deck: BattleCard[];
  hp: number;
  maxHp: number;
  used: string[];
}

export interface DefenseAnswer {
  questionId: string;
  submitted: number;
  correctOption: number;
}

/** One answered defense question, kept after the turn for the battle recap. */
export interface QuestionReview {
  prompt: string;
  answer: string;
  /** The option the defender chose; null when the clock ran out. */
  chosen: string | null;
  correct: boolean;
  explanation?: string;
}

export interface BattleTurn {
  attackerId: string;
  defenderId: string;
  card: BattleCard;
  correct: number;
  total: number;
  damage: number;
  hpBefore: number;
  hpAfter: number;
  /** Battles stored before recaps existed have none. */
  review?: QuestionReview[];
}

/**
 * Link to the card's Wikipedia article that scrolls to and highlights the
 * answer (a text fragment). Browsers without text-fragment support, or an
 * answer worded differently in the article, simply open the article.
 */
export function articleFactUrl(card: Pick<BattleCard, 'title' | 'wikiTitle'>, answer: string) {
  const page = wikipediaArticleUrl(card.wikiTitle ?? card.title);
  const fragment = answer.trim();
  if (!fragment) return page;
  // `-`, `,` and `&` have meaning inside a text directive.
  return `${page}#:~:text=${encodeURIComponent(fragment).replace(/-/g, '%2D')}`;
}

export interface BattleState {
  players: [Fighter, Fighter];
  turnUserId: string | null;
  quizzes: Record<string, BattleQuizQuestion[]>;
  pending: {
    cardId: string;
    attackerId: string;
    answers: DefenseAnswer[];
    /** When the current question was opened; null until the defender opens it. */
    openedAt?: number | null;
  } | null;
  history: BattleTurn[];
  winnerId: string | null;
  /**
   * `timeout`: a player let their 24-hour turn clock run out. With a winner,
   * the idle player lost; without one, nobody had attacked yet (a draw).
   */
  reason: 'ko' | 'hp' | 'forfeit' | 'timeout' | null;
  /**
   * Players paid nothing for this battle because it was a practice match: a
   * battle against a player run by the game past their daily rewarded ones
   * (`TIER_LIMITS.dailyDuels`), or both players when they already had their
   * paid battles of the day (`lib/fair-play.ts`). Set when the battle is settled.
   */
  practice?: string[];
  /**
   * The two players' first battles of the day against each other were over: this one paid
   * `REDUCED_BATTLE_SHARE` of the coins and, like a practice match, did not score.
   */
  reducedPay?: boolean;
  /**
   * Players paid no coins although the battle scored: against a player run by the game, past
   * their daily paid ones (`TIER_LIMITS.dailyPaidBotBattles`) but not yet practice.
   */
  scoreOnly?: string[];
  /** Each player's last reaction: its place in PARTY_REACTIONS, and how many turns were played. */
  reactions?: Record<string, { reaction: number; turn: number }>;
}

export interface PartyPlayer {
  id: string;
  username: string;
  card: BattleCard | null;
  score: number;
}

export interface PartyQuestion {
  card: BattleCard;
  proposedBy: string | null;
  quiz: BattleQuizQuestion;
  /** How many players got it right, once it has closed. */
  right?: number;
}

/** What one player did over a group battle, for the highlights at its end. */
export interface PartyTally {
  right: number;
  /** Right answers in a row: now, and the longest run of the game. */
  run: number;
  best: number;
  /** Questions nobody else got. */
  alone: number;
  /** Time taken by all the right answers together. */
  ms: number;
  /** One letter per question: "y" for a right answer, "n" otherwise. */
  marks?: string;
}

export interface PartyState {
  /** When the host last looked at the waiting room (see `partyHostAway`). */
  hostSeenAt?: number;
  players: PartyPlayer[];
  questions: PartyQuestion[];
  /** How many questions the host asked for; absent for the usual number. */
  length?: number;
  /** Well-known cards drawn when the group was made, for the questions its players leave open. */
  filler?: string[];
  index: number;
  phase: 'lobby' | 'question' | 'reveal' | 'finished' | 'cancelled';
  endsAt: number | null;
  answers: Record<string, number>;
  /** How long each player took over the question on screen, in milliseconds. */
  took?: Record<string, number>;
  tallies?: Record<string, PartyTally>;
  /** Its host deleted their account: it does not count as a group its new owner created. */
  inherited?: boolean;
  /** Player id to place in PARTY_REACTIONS, for the answer now on screen. */
  reactions?: Record<string, number>;
  /** Questions each player has let pass in a row; absent when they answered the last one. */
  missed?: Record<string, number>;
  /** Players the host removed from the waiting room: they cannot come back, next games included. */
  removed?: string[];
  /** The group its players made with "Play again", and who pressed it first. */
  next?: { code: string; by: string };
  reveal: {
    correctOption: number;
    counts: number[];
    answeredTotal: number;
    points: number;
  } | null;
}

export function partyPoints(correctCount: number, total: number): number {
  if (total <= 0 || correctCount <= 0) return 0;
  return 10 * correctCount < total ? 30 : 2 * correctCount <= total ? 20 : 10;
}

export function partyEligible(rarity: RarityTier): boolean {
  return ['RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'].includes(rarity);
}

export function partyCode(random: () => number): string {
  return Array.from(
    { length: 6 },
    () => CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)],
  ).join('');
}

/** WikiCoins for winning and for losing a finished Wiki Battle. */
export const WIKI_BATTLE_WIN_COINS = 50;
export const WIKI_BATTLE_LOSS_COINS = 10;

/**
 * Coins a player receives when a battle ends. A forfeit pays the player who
 * quit nothing, and pays nobody when it comes before the first attack has
 * resolved: otherwise two accounts could farm coins by creating and
 * forfeiting battles without playing them.
 */
export function battleCoins(
  state: Pick<BattleState, 'winnerId' | 'reason'> & {
    history: readonly unknown[];
    players?: ReadonlyArray<{ id: string; deck: ReadonlyArray<{ trending?: boolean }> }>;
  },
  playerId: string,
): number {
  if (!state.winnerId) return 0;
  const won = playerId === state.winnerId;
  // Trending cards in the winner's deck add a small bonus to the win.
  const bonus = won
    ? trendingBonus(state.players?.find((player) => player.id === playerId)?.deck ?? [])
    : 0;
  if (state.reason === 'forfeit')
    return won && state.history.length > 0 ? WIKI_BATTLE_WIN_COINS + bonus : 0;
  // A timeout only names a winner once an attack was made (see
  // settleTurnTimeout); the player who let the clock run out earns nothing.
  if (state.reason === 'timeout') return won ? WIKI_BATTLE_WIN_COINS + bonus : 0;
  return won ? WIKI_BATTLE_WIN_COINS + bonus : WIKI_BATTLE_LOSS_COINS;
}

/** What a settled battle put in a player's balance: nothing or a share when it was not paid in full. */
export function paidBattleCoins(
  state: Parameters<typeof battleCoins>[0] &
    Pick<BattleState, 'practice' | 'reducedPay' | 'scoreOnly'>,
  playerId: string,
): number {
  const coins = battleCoins(state, playerId);
  if (state.reducedPay) return Math.round(coins * REDUCED_BATTLE_SHARE);
  return state.practice?.includes(playerId) || state.scoreOnly?.includes(playerId) ? 0 : coins;
}

/**
 * The player who owes the next move in an active battle: the defender while
 * an attack waits for answers, otherwise the player whose turn it is.
 */
export function playerToMove(state: {
  players: Array<{ id: string }>;
  pending: { attackerId: string } | null;
  turnUserId: string | null;
}) {
  if (state.pending) return state.players.find((p) => p.id !== state.pending!.attackerId)!.id;
  return state.turnUserId;
}

/** While something moves, a rival's play shows within two seconds. */
const BATTLE_READ_MS = 2_000;
/** While it is your move, all that can happen without you is a forfeit. */
const OWN_MOVE_READ_MS = 10_000;
const QUIET_READ_MS = 30_000;
/** Once it is over, only a reaction can still come. */
const OVER_READ_MS = 5_000;

/** Whether an open battle waits for this player: a deck to lock, an attack or a defense. */
export function isYourMove(
  view: Pick<BattleView, 'status' | 'players' | 'pending' | 'turnUserId'>,
  userId: string,
): boolean {
  if (view.status === 'deck_selection')
    return view.players.find((p) => p.id === userId)?.deckReady === false;
  return view.status === 'active' && playerToMove(view) === userId;
}

/**
 * How often an open battle page asks for news. `recent`: something changed in the last two
 * minutes. A player run by the game replies within the player's own request, so on your move
 * against one there is nothing to ask for; the question's clock is the one thing to double check.
 */
export function battleReadMs(
  view: Pick<BattleView, 'status' | 'players' | 'pending' | 'turnUserId'> | null,
  userId: string,
  recent: boolean,
): number {
  if (!recent) return QUIET_READ_MS;
  if (!view) return BATTLE_READ_MS;
  if (view.status === 'completed') return OVER_READ_MS;
  if (!isYourMove(view, userId)) return BATTLE_READ_MS;
  const againstBot = view.players.some((p) => p.id !== userId && p.isBot);
  return againstBot && !view.pending?.openedAt ? QUIET_READ_MS : OWN_MOVE_READ_MS;
}

/** The part of a battle that says who has to play and who won (see `readTurnStates`). */
export interface TurnState {
  players: Array<{ id: string; deck: { length: number } }>;
  pending: { attackerId: string } | null;
  turnUserId: string | null;
  winnerId: string | null;
}

/** Whether a live battle waits for this player: to answer, lock a deck, attack or defend. */
export function owesMove(status: string, state: TurnState, userId: string): boolean {
  if (status === 'pending') return state.players[1]?.id === userId;
  if (status === 'deck_selection') {
    return state.players.some((player) => player.id === userId && player.deck.length === 0);
  }
  return status === 'active' && playerToMove(state) === userId;
}

/**
 * Ends a battle whose turn clock ran out. An invitation nobody accepted is
 * cancelled. If nobody has attacked yet (decks still being chosen, or the
 * first attacker never attacked) it is a draw that pays no one. Otherwise the
 * player who owed the move loses: the other player wins as if they had
 * forfeited. A waiting attack is not scored, since scoring it could hand the
 * idle player the win on the last turn. Returns the new status and whether
 * rewards are due.
 */
export function settleTurnTimeout(
  state: BattleState,
  status: string,
): { status: 'cancelled' | 'completed'; pay: boolean } {
  const idle = status === 'active' ? playerToMove(state) : null;
  const attacked = state.history.length > 0 || state.pending !== null;
  state.quizzes = {};
  state.pending = null;
  state.turnUserId = null;
  if (status === 'pending') return { status: 'cancelled', pay: false };
  state.reason = 'timeout';
  if (!idle || !attacked) {
    state.winnerId = null;
    return { status: 'completed', pay: false };
  }
  state.winnerId = state.players.find((p) => p.id !== idle)!.id;
  return { status: 'completed', pay: true };
}

/** Resolves exactly one defense after all of its persisted answers arrive. */
export function resolveDefense(state: BattleState): boolean {
  const pending = state.pending;
  if (!pending) return false;
  const attacker = state.players.find((p) => p.id === pending.attackerId)!;
  const defender = state.players.find((p) => p.id !== pending.attackerId)!;
  const card = attacker.deck.find((c) => c.copyId === pending.cardId)!;
  const quiz = state.quizzes[card.copyId]!;
  if (pending.answers.length !== quiz.length) return false;
  const correct = pending.answers.filter((a) => a.submitted === a.correctOption).length;
  const review = quiz.map((question) => {
    const answer = pending.answers.find((a) => a.questionId === question.id);
    const chosen =
      answer && answer.submitted >= 0 ? (question.options[answer.submitted] ?? null) : null;
    return {
      prompt: question.prompt,
      answer: question.options[question.answerIndex],
      chosen,
      correct: answer !== undefined && answer.submitted === question.answerIndex,
      ...(question.explanation ? { explanation: question.explanation } : {}),
    };
  });
  const damage = tacticalDamage(card.atk, quiz.length - correct, quiz.length);
  const hpBefore = defender.hp;
  defender.hp = Math.max(0, defender.hp - damage);
  attacker.used.push(card.copyId);
  state.history.push({
    attackerId: attacker.id,
    defenderId: defender.id,
    card,
    correct,
    total: quiz.length,
    damage,
    hpBefore,
    hpAfter: defender.hp,
    review,
  });
  state.pending = null;
  state.turnUserId = defender.id;
  const [a, b] = state.players;
  const end = evaluateTacticalEnd({
    challengerHp: a.hp,
    opponentHp: b.hp,
    challengerMaxHp: a.maxHp,
    opponentMaxHp: b.maxHp,
    challengerUsed: a.used.length,
    opponentUsed: b.used.length,
    lastDefender: defender.id === a.id ? 'challenger' : 'opponent',
  });
  if (!end.over) return false;
  state.winnerId = end.winner === 'challenger' ? a.id : end.winner === 'opponent' ? b.id : null;
  state.reason = defender.hp === 0 ? 'ko' : 'hp';
  state.turnUserId = null;
  state.quizzes = {};
  return true;
}

/**
 * Records a timed-out answer if the open question's clock (plus grace) has
 * run out, then resolves the turn if that was its last question. Runs on
 * every read and action, so an abandoned question can't stall the battle.
 */
export function expireDefense(
  state: BattleState,
  now: number,
): { changed: boolean; ended: boolean } {
  const pending = state.pending;
  if (!pending?.openedAt || now <= pending.openedAt + DEFENSE_QUESTION_MS + DEFENSE_GRACE_MS) {
    return { changed: false, ended: false };
  }
  const question = state.quizzes[pending.cardId]?.[pending.answers.length];
  if (!question) return { changed: false, ended: false };
  pending.answers.push({
    questionId: question.id,
    submitted: TIMED_OUT,
    correctOption: question.answerIndex,
  });
  pending.openedAt = null;
  return { changed: true, ended: resolveDefense(state) };
}

/** When the phase now running ends for good; a question waits a little for late answers. */
export function partyDeadline(state: PartyState): number | null {
  if (state.endsAt === null) return null;
  return state.phase === 'question' ? state.endsAt + PARTY_GRACE_MS : state.endsAt;
}

/** How long after this answer the group game moves on by itself, or null when nothing is timed. */
export function partyMovesOnIn(
  view: Pick<PartyView, 'phase' | 'endsAt' | 'serverTime'>,
): number | null {
  if (view.endsAt === null) return null;
  const end = view.phase === 'question' ? view.endsAt + PARTY_GRACE_MS : view.endsAt;
  return Math.max(0, end - view.serverTime);
}

/** Close the running question: count the answers, pay the points and show the result. */
function revealAnswer(state: PartyState, now: number): void {
  const question = state.questions[state.index]!;
  const counts = [0, 0, 0, 0];
  for (const answer of Object.values(state.answers)) counts[answer]! += 1;
  const right = counts[question.quiz.answerIndex]!;
  const points = partyPoints(right, state.players.length);
  question.right = right;
  const missed: Record<string, number> = {};
  const tallies: Record<string, PartyTally> = {};
  for (const player of state.players) {
    const knew = state.answers[player.id] === question.quiz.answerIndex;
    if (knew) player.score += points;
    const before: PartyTally = state.tallies?.[player.id] ?? {
      right: 0,
      run: 0,
      best: 0,
      alone: 0,
      ms: 0,
    };
    const run = knew ? before.run + 1 : 0;
    tallies[player.id] = {
      right: before.right + (knew ? 1 : 0),
      run,
      best: Math.max(before.best, run),
      alone: before.alone + (knew && right === 1 ? 1 : 0),
      ms: before.ms + (knew ? (state.took?.[player.id] ?? QUESTION_MS) : 0),
      marks: (before.marks ?? '') + (knew ? 'y' : 'n'),
    };
    if (!(player.id in state.answers)) missed[player.id] = (state.missed?.[player.id] ?? 0) + 1;
  }
  state.missed = missed;
  state.tallies = tallies;
  delete state.took;
  state.reveal = {
    correctOption: question.quiz.answerIndex,
    counts,
    answeredTotal: Object.keys(state.answers).length,
    points,
  };
  state.phase = 'reveal';
  state.endsAt = now + REVEAL_MS;
}

/** After this many questions in a row without an answer, a player has left: nobody waits for them. */
const MISSES_TO_BE_AWAY = 3;

/** A player's first choice is final: a network retry cannot change it. */
export function answerInParty(
  state: PartyState,
  playerId: string,
  answer: number,
  now: number,
): void {
  if (playerId in state.answers) return;
  state.answers[playerId] = answer;
  const left = state.endsAt === null ? 0 : state.endsAt - now;
  state.took = {
    ...state.took,
    [playerId]: Math.round(Math.min(QUESTION_MS, Math.max(0, QUESTION_MS - left))),
  };
}

/** Nobody left to wait for: show the result without running down the clock. */
export function revealIfAllAnswered(state: PartyState, now: number): boolean {
  if (state.phase !== 'question') return false;
  const waited = state.players.some(
    ({ id }) => !(id in state.answers) && (state.missed?.[id] ?? 0) < MISSES_TO_BE_AWAY,
  );
  if (waited) return false;
  revealAnswer(state, now);
  return true;
}

/** Advance by server deadlines, including absent players and disconnected hosts. */
export function advanceParty(state: PartyState, now: number): boolean {
  let changed = false;
  for (
    let deadline = partyDeadline(state);
    deadline !== null && now >= deadline;
    deadline = partyDeadline(state)
  ) {
    changed = true;
    if (state.phase === 'question') {
      revealAnswer(state, deadline);
    } else if (state.phase === 'reveal') {
      delete state.reactions;
      if (state.index + 1 === state.questions.length) {
        state.phase = 'finished';
        state.endsAt = null;
      } else {
        state.index += 1;
        state.phase = 'question';
        state.answers = {};
        state.reveal = null;
        state.endsAt = deadline + QUESTION_MS;
      }
    } else {
      state.endsAt = null;
    }
  }
  return changed;
}

/**
 * `hideOpponentDecksFor`: during deck selection, the named viewer sees only
 * whether the other side has locked in (`deckReady`), never which cards, so
 * the second player cannot counter-pick the first one's deck.
 */
export function publicBattle(state: BattleState, options: { hideOpponentDecksFor?: string } = {}) {
  const pending = state.pending;
  const quiz = pending ? (state.quizzes[pending.cardId] ?? []) : [];
  const openedAt = pending?.openedAt ?? null;
  // Answered questions plus the open one: later questions stay on the server.
  const shown = pending ? quiz.slice(0, pending.answers.length + (openedAt ? 1 : 0)) : [];
  return {
    players: state.players.map((p) => ({
      ...p,
      deckReady: p.deck.length > 0,
      deck:
        options.hideOpponentDecksFor && p.id !== options.hideOpponentDecksFor
          ? []
          : p.deck.map(publicCard),
    })),
    turnUserId: state.turnUserId,
    history: state.history.map((turn) => ({ ...turn, card: publicCard(turn.card) })),
    winnerId: state.winnerId,
    reason: state.reason,
    practice: state.practice ?? [],
    reducedPay: state.reducedPay ?? false,
    scoreOnly: state.scoreOnly ?? [],
    reactions: liveReactions(state),
    pending: pending
      ? {
          ...pending,
          openedAt,
          deadline: openedAt ? openedAt + DEFENSE_QUESTION_MS : null,
          total: quiz.length,
          // An explanation names the answer: only answered questions carry one.
          questions: shown.map(({ answerIndex: _key, explanation, ...q }, i) =>
            i < pending.answers.length && explanation ? { ...q, explanation } : q,
          ),
        }
      : null,
  };
}

/** Player id to reaction, for those about the turn on screen: each new turn starts afresh. */
function liveReactions(state: BattleState): Record<string, number> {
  return Object.fromEntries(
    Object.entries(state.reactions ?? {}).flatMap(([id, { reaction, turn }]) =>
      turn === state.history.length ? [[id, reaction]] : [],
    ),
  );
}

/**
 * Note a player's reaction in a 1v1 battle; the last one they chose stands. Against a player run
 * by the game, who would never see it, or about a turn that has passed, it is let go: false.
 */
export function reactInBattle(
  state: BattleState,
  status: string,
  playerId: string,
  turn: number,
  reaction: number,
): boolean {
  if (!['active', 'completed'].includes(status) || turn !== state.history.length) return false;
  if (!PARTY_REACTIONS[reaction] || state.players.some((player) => player.isBot)) return false;
  const sent = state.reactions?.[playerId];
  if (sent?.turn === turn && sent.reaction === reaction) return false;
  state.reactions = { ...state.reactions, [playerId]: { reaction, turn } };
  return true;
}

/** A card without its article: the text and the categories can answer its questions. */
export function publicCard({
  snippet: _snippet,
  description: _description,
  categories: _categories,
  ...card
}: BattleCard) {
  return card;
}

/**
 * Drops the articles from the decks. They only serve to write the questions, and
 * battles are kept for good: they were close to half of what each one takes.
 */
export function forgetArticles(state: BattleState): void {
  for (const card of state.players.flatMap((player) => player.deck)) {
    card.snippet = '';
    delete card.description;
    delete card.categories;
  }
}

/**
 * Note a player's reaction to the answer on screen; the last one they chose stands.
 * One that comes too late, or in a crowd, is let go without a word: false.
 */
export function reactInParty(
  state: PartyState,
  playerId: string,
  index: number,
  reaction: number,
): boolean {
  if (state.phase !== 'reveal' || state.index !== index) return false;
  if (state.players.length > PARTY_REACTIONS_MAX_PLAYERS || !PARTY_REACTIONS[reaction])
    return false;
  if (state.reactions?.[playerId] === reaction) return false;
  state.reactions = { ...state.reactions, [playerId]: reaction };
  return true;
}

export interface PartyHighlight {
  kind: 'fastest' | 'streak' | 'alone' | 'toughest';
  /** Player names, or the article of the toughest question. */
  who: string;
  detail: string;
}

/** What the players will talk about after a group battle; empty for games played before it was noted. */
export function partyHighlights(
  state: Pick<PartyState, 'players' | 'questions' | 'tallies'>,
): PartyHighlight[] {
  const played = state.players.flatMap((player) => {
    const tally = state.tallies?.[player.id];
    return tally ? [{ username: player.username, ...tally }] : [];
  });
  if (!played.length) return [];
  /** The one or two players on top; more of them share nothing worth a mention. */
  const top = (score: (player: (typeof played)[number]) => number, least: number) => {
    const best = Math.max(...played.map(score));
    const names = played.filter((p) => score(p) === best).map((p) => p.username);
    return best >= least && names.length <= 2 ? { best, who: names.join(' and ') } : null;
  };
  const highlights: PartyHighlight[] = [];

  // A third of the game right, so that one lucky tap is not the quickest mind of the evening.
  const enough = Math.max(2, Math.ceil(state.questions.length / 3));
  const quick = played
    .filter((p) => p.right >= enough)
    .sort((a, b) => a.ms / a.right - b.ms / b.right)[0];
  if (quick)
    highlights.push({
      kind: 'fastest',
      who: quick.username,
      detail: `${(quick.ms / quick.right / 1000).toFixed(1)} s per right answer`,
    });
  const streak = top((p) => p.best, 3);
  if (streak)
    highlights.push({ kind: 'streak', who: streak.who, detail: `${streak.best} right in a row` });
  const alone = top((p) => p.alone, 1);
  if (alone)
    highlights.push({
      kind: 'alone',
      who: alone.who,
      detail: `The only one to know ${alone.best === 1 ? 'an answer' : `${alone.best} answers`}`,
    });
  const toughest = [...state.questions]
    .filter((q) => q.right !== undefined)
    .sort((a, b) => a.right! - b.right!)[0];
  if (toughest && 2 * toughest.right! < state.players.length)
    highlights.push({
      kind: 'toughest',
      who: toughest.card.title,
      detail: toughest.right
        ? `Only ${toughest.right} of ${state.players.length} knew it`
        : 'Nobody knew it',
    });
  return highlights;
}

/** How often the host's visit to the waiting room is written down. */
export const PARTY_HOST_SEEN_MS = 20_000;
const PARTY_HOST_AWAY_MS = 2 * 60_000;

/** Whether the host has been gone from the waiting room for two minutes. */
export function partyHostAway(state: PartyState, now: number): boolean {
  return (
    state.phase === 'lobby' &&
    state.hostSeenAt !== undefined &&
    now - state.hostSeenAt > PARTY_HOST_AWAY_MS
  );
}

export function publicParty(state: PartyState, viewerId: string) {
  const question = state.questions[state.index];
  const mine = state.players.find((p) => p.id === viewerId);
  const ranking = [...state.players].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const marks = state.tallies?.[viewerId]?.marks ?? '';
  return {
    phase: state.phase,
    index: state.index,
    total: state.questions.length,
    length: state.length ?? PARTY_QUESTIONS,
    endsAt: state.endsAt,
    // Other players' cards show in the lobby only: 300 of them made each poll of a game 124 kB.
    players: state.players.map((p) => ({
      ...p,
      card: p.card && (state.phase === 'lobby' || p.id === viewerId) ? publicCard(p.card) : null,
    })),
    question:
      question && mine && ['question', 'reveal'].includes(state.phase)
        ? {
            card: publicCard(question.card),
            proposedBy: question.proposedBy,
            quiz: {
              id: question.quiz.id,
              prompt: question.quiz.prompt,
              options: question.quiz.options,
              // Names the answer, so only once the question has closed.
              explanation: state.phase === 'reveal' ? (question.quiz.explanation ?? null) : null,
            },
          }
        : null,
    // Every question with its answer, to read over once the game has ended.
    recap:
      state.phase === 'finished' && mine
        ? state.questions.map(({ card, quiz, right }, i) => ({
            title: card.title,
            wikiTitle: card.wikiTitle,
            prompt: quiz.prompt,
            answer: quiz.options[quiz.answerIndex],
            explanation: quiz.explanation ?? null,
            right: right ?? null,
            // A game that was running when answers began to be noted has too few of them.
            knew: marks.length === state.questions.length ? marks[i] === 'y' : null,
          }))
        : [],
    highlights: state.phase === 'finished' ? partyHighlights(state) : [],
    /** The host removed the player who looks. */
    removed: state.removed?.includes(viewerId) ?? false,
    myAnswer: state.answers[viewerId] ?? null,
    answersIn: Object.keys(state.answers).length,
    reveal: state.phase === 'reveal' && mine ? state.reveal : null,
    /** Player id to reaction while an answer is shown; null where there are none to send. */
    reactions:
      state.phase === 'reveal' && mine && state.players.length <= PARTY_REACTIONS_MAX_PLAYERS
        ? (state.reactions ?? {})
        : null,
    ranking: ranking.map((p, i) => ({
      id: p.id,
      username: p.username,
      score: p.score,
      rank:
        i > 0 && ranking[i - 1]!.score === p.score
          ? ranking.findIndex((v) => v.score === p.score) + 1
          : i + 1,
    })),
  };
}

export type BattleView = ReturnType<typeof publicBattle> & {
  id: string;
  serverTime: number;
  status: string;
  expiresAt: string;
  headToHead: [number, number];
  /** Ranked ladder outcome once the battle is completed (null when unrated). */
  rating?: BattleRatingResult | null;
};
export type PartyView = ReturnType<typeof publicParty> & {
  code: string;
  hostId: string;
  /** The host closed the waiting room: any player may start the game. */
  hostAway: boolean;
  /** Player id to photo; empty in a large group. */
  photos?: Record<string, AvatarCardView | null>;
  /** The same players are gathering for another game. */
  next?: { code: string; by: string } | null;
  serverTime: number;
};

/** How long the defender's last answer stays on screen before the turn's result. */
export const LAST_ANSWER_MS = 2_200;

/**
 * The defender's last answer ends the turn on the server, which sends the next
 * screen at once. This rebuilds the question with that answer marked, from the
 * view before it and the turn's review, or null when there is nothing to show.
 */
export function lastAnswerView(
  before: BattleView,
  after: BattleView,
  userId: string,
): BattleView | null {
  const pending = before.pending;
  if (!pending || pending.attackerId === userId || pending.openedAt === null) return null;
  if (after.history.length !== before.history.length + 1) return null;
  const question = pending.questions[pending.answers.length];
  const review = after.history.at(-1)?.review?.at(-1);
  if (!question || !review || review.prompt !== question.prompt) return null;
  const { explanation } = review;
  return {
    ...before,
    pending: {
      ...pending,
      openedAt: null,
      deadline: null,
      answers: [
        ...pending.answers,
        {
          questionId: question.id,
          submitted: review.chosen === null ? TIMED_OUT : question.options.indexOf(review.chosen),
          correctOption: question.options.indexOf(review.answer),
        },
      ],
      questions: pending.questions.map((q) =>
        q.id === question.id && explanation ? { ...q, explanation } : q,
      ),
    },
  };
}
