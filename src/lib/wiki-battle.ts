import { evaluateTacticalEnd, tacticalDamage, type BattleQuizQuestion } from '@/lib/battles';
import type { RarityTier } from '@/lib/scoring';

export const PARTY_MIN = 3;
export const PARTY_MAX = 300;
export const PARTY_QUESTIONS = 15;
export const QUESTION_MS = 15_000;
export const REVEAL_MS = 4_000;
export const BATTLE_EXPIRY_MS = 24 * 60 * 60 * 1000;
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export interface BattleCard {
  isSensitive?: boolean;
  categories?: string[];
  copyId: string;
  id: string;
  title: string;
  image: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  snippet: string;
}

export interface Fighter {
  id: string;
  username: string;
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

export interface BattleTurn {
  attackerId: string;
  defenderId: string;
  card: BattleCard;
  correct: number;
  total: number;
  damage: number;
  hpBefore: number;
  hpAfter: number;
}

export interface BattleState {
  players: [Fighter, Fighter];
  turnUserId: string | null;
  quizzes: Record<string, BattleQuizQuestion[]>;
  pending: { cardId: string; attackerId: string; answers: DefenseAnswer[] } | null;
  history: BattleTurn[];
  winnerId: string | null;
  reason: 'ko' | 'hp' | 'forfeit' | null;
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
}

export interface PartyState {
  players: PartyPlayer[];
  questions: PartyQuestion[];
  index: number;
  phase: 'lobby' | 'question' | 'reveal' | 'finished' | 'cancelled';
  endsAt: number | null;
  answers: Record<string, number>;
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

/** Server-side article clozes; the reference site's generator is undocumented. */
export function articleQuiz(
  card: BattleCard,
  random: () => number,
  limit = 3,
): BattleQuizQuestion[] {
  const sentences = (card.snippet.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g) ?? []).filter(
    (sentence) => sentence.trim().length > 30 && sentence.length < 500,
  );
  const questions: BattleQuizQuestion[] = [];
  const used = new Set<string>();
  // Prefer different sentences, then reuse a short lead with a different blank.
  for (const sentence of [...sentences, ...sentences, ...sentences]) {
    const candidates = (sentence.match(/\b[A-Za-z][A-Za-z'-]{4,}\b/g) ?? []).filter(
      (word) =>
        !card.title.toLowerCase().includes(word.toLowerCase()) &&
        !/^(about|after|before|their|there|these|those|which|where|while|would|during|through|known)$/i.test(
          word,
        ),
    );
    const answer = candidates.find((word) => !used.has(word.toLowerCase()));
    if (!answer) continue;
    used.add(answer.toLowerCase());
    const distractors = [
      'architecture',
      'chemistry',
      'politics',
      'literature',
      'geography',
      'astronomy',
      'philosophy',
      'engineering',
      'agriculture',
      'language',
      'mathematics',
      'medicine',
    ].filter((word) => !sentence.toLowerCase().includes(word));
    if (distractors.length < 3) continue;
    const options = [answer, ...distractors.slice(0, 3)];
    for (let i = 3; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [options[i], options[j]] = [options[j]!, options[i]!];
    }
    questions.push({
      id: `article-${questions.length}`,
      prompt: `Complete the Wikipedia summary of “${card.title}”: ${sentence.trim().replaceAll(new RegExp(`\\b${answer}\\b`, 'gi'), '_____')}`,
      options: options as [string, string, string, string],
      answerIndex: options.indexOf(answer) as 0 | 1 | 2 | 3,
    });
    if (questions.length >= limit) break;
  }
  return questions;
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

/** Advance by server deadlines, including absent players and disconnected hosts. */
export function advanceParty(state: PartyState, now: number): boolean {
  let changed = false;
  while (state.endsAt !== null && now >= state.endsAt) {
    changed = true;
    const deadline = state.endsAt;
    if (state.phase === 'question') {
      const question = state.questions[state.index]!;
      const counts = [0, 0, 0, 0];
      for (const answer of Object.values(state.answers)) counts[answer]! += 1;
      const points = partyPoints(counts[question.quiz.answerIndex]!, state.players.length);
      for (const player of state.players) {
        if (state.answers[player.id] === question.quiz.answerIndex) player.score += points;
      }
      state.reveal = {
        correctOption: question.quiz.answerIndex,
        counts,
        answeredTotal: Object.keys(state.answers).length,
        points,
      };
      state.phase = 'reveal';
      state.endsAt = deadline + REVEAL_MS;
    } else if (state.phase === 'reveal') {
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

export function publicBattle(state: BattleState) {
  const pending = state.pending;
  const quiz = pending ? (state.quizzes[pending.cardId] ?? []) : [];
  return {
    players: state.players.map((p) => ({ ...p, deck: p.deck.map(publicCard) })),
    turnUserId: state.turnUserId,
    history: state.history.map((turn) => ({ ...turn, card: publicCard(turn.card) })),
    winnerId: state.winnerId,
    reason: state.reason,
    pending: pending
      ? { ...pending, questions: quiz.map(({ answerIndex: _key, ...q }) => q) }
      : null,
  };
}

export function publicCard({ snippet: _snippet, ...card }: BattleCard) {
  return card;
}

export function publicParty(state: PartyState, viewerId: string) {
  const question = state.questions[state.index];
  const mine = state.players.find((p) => p.id === viewerId);
  const ranking = [...state.players].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return {
    phase: state.phase,
    index: state.index,
    total: state.questions.length,
    endsAt: state.endsAt,
    players: state.players.map((p) => ({ ...p, card: p.card ? publicCard(p.card) : null })),
    question:
      question && mine && ['question', 'reveal'].includes(state.phase)
        ? {
            card: publicCard(question.card),
            proposedBy: question.proposedBy,
            quiz: {
              id: question.quiz.id,
              prompt: question.quiz.prompt,
              options: question.quiz.options,
            },
          }
        : null,
    myAnswer: state.answers[viewerId] ?? null,
    answersIn: Object.keys(state.answers).length,
    reveal: state.phase === 'reveal' && mine ? state.reveal : null,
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
  status: string;
  expiresAt: string;
  headToHead: [number, number];
};
export type PartyView = ReturnType<typeof publicParty> & {
  code: string;
  hostId: string;
  serverTime: number;
};
