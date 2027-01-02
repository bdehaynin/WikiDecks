/**
 * lib/first-steps.ts
 * ---------------------------------------------------------------------------
 * Guided first steps for new players: four things that show what the game
 * is about, each with a small coin reward, and a bonus once all four are
 * done. Pure module - no I/O.
 *
 * Progress is read from what the player has already done (cards owned, a
 * favourite, a guild seat, a battle win), so nothing has to be tracked
 * separately and a step done before the checklist appeared still counts.
 * Only claims and the "hide" choice are stored. The checklist is offered
 * to accounts younger than `FIRST_STEPS_WINDOW_DAYS`.
 */

export const FIRST_STEP_IDS = ['open_pack', 'win_battle', 'favorite_card', 'join_guild'] as const;
export type FirstStepId = (typeof FIRST_STEP_IDS)[number];

export const FIRST_STEP_REWARD = 25;
export const FIRST_STEPS_COMPLETE_BONUS = 50;
export const FIRST_STEPS_WINDOW_DAYS = 30;

export interface FirstStepDefinition {
  id: FirstStepId;
  title: string;
  hint: string;
  href: string;
  cta: string;
}

export const FIRST_STEPS: readonly FirstStepDefinition[] = [
  {
    id: 'open_pack',
    title: 'Open your first pack',
    hint: 'Every card is a real Wikipedia article. Rarity comes from how often it is read.',
    href: '/pack',
    cta: 'Open a pack',
  },
  {
    id: 'win_battle',
    title: 'Win a battle',
    hint: 'Three cards, a few quiz questions about their articles. Group battles do not count.',
    href: '/battle',
    cta: 'Go to Battle',
  },
  {
    id: 'favorite_card',
    title: 'Favorite a card you like',
    hint: 'Tap the star on any card in your collection.',
    href: '/collection',
    cta: 'Go to collection',
  },
  {
    id: 'join_guild',
    title: "Join a guild, like Newcomers' Lodge",
    hint: 'Guild mates share wishlists, chat and give each other cards.',
    href: '/guilds',
    cta: 'Find a guild',
  },
];

export function isFirstStepId(value: unknown): value is FirstStepId {
  return typeof value === 'string' && (FIRST_STEP_IDS as readonly string[]).includes(value);
}

export type FirstStepsProgress = Record<FirstStepId, boolean>;

export interface FirstStepView extends FirstStepDefinition {
  done: boolean;
  claimed: boolean;
  reward: number;
}

export interface FirstStepsView {
  /** False once hidden, finished and paid, or past the newcomer window. */
  visible: boolean;
  steps: FirstStepView[];
  doneCount: number;
  bonus: number;
  bonusClaimed: boolean;
  /** False while the players run by the game are off: there is no quick match to offer. */
  quickMatch?: boolean;
}

/** The bonus is stored as its own claim so it can only ever pay once. */
export const FIRST_STEPS_BONUS_CLAIM = 'all_done';

export function isNewcomer(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() < FIRST_STEPS_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

export function buildFirstStepsView(input: {
  progress: FirstStepsProgress;
  claimed: readonly string[];
  dismissed: boolean;
  createdAt: Date;
  now: Date;
}): FirstStepsView {
  const claimed = new Set(input.claimed);
  const steps = FIRST_STEPS.map((step) => ({
    ...step,
    done: input.progress[step.id] || claimed.has(step.id),
    claimed: claimed.has(step.id),
    reward: FIRST_STEP_REWARD,
  }));
  const doneCount = steps.filter((step) => step.done).length;
  const bonusClaimed = claimed.has(FIRST_STEPS_BONUS_CLAIM);
  const allPaid = steps.every((step) => step.claimed) && bonusClaimed;
  return {
    visible: !input.dismissed && !allPaid && isNewcomer(input.createdAt, input.now),
    steps,
    doneCount,
    bonus: FIRST_STEPS_COMPLETE_BONUS,
    bonusClaimed,
  };
}

/** The pages that show the list: where the first two steps happen, and where an invite link leads. */
export type FirstStepsPage = 'pack' | 'battle' | 'invite';

/** The first step still to do, in order, or null once all are done. */
export function nextStep(view: FirstStepsView): FirstStepView | null {
  return view.steps.find((step) => !step.done) ?? null;
}

/** `data-guide-target` of the control the next step needs, when it is on this page. */
export function stepTarget(view: FirstStepsView, page: FirstStepsPage): string | null {
  const next = nextStep(view)?.id;
  if (page === 'pack' && next === 'open_pack') return 'open-pack';
  if (page === 'battle' && next === 'win_battle') return 'quick-match';
  return null;
}

/** Still finding their feet: no offers yet. */
export function isSettlingIn(view: FirstStepsView): boolean {
  const done = (id: FirstStepId) => view.steps.some((step) => step.id === id && step.done);
  return !done('open_pack') || (view.visible && !done('win_battle'));
}

export type FirstStepClaimPlan =
  | { ok: false; reason: 'NOT_DONE' | 'ALREADY_CLAIMED' | 'NOT_NEWCOMER' }
  | { ok: true; coins: number; claims: string[] };

/**
 * Coins and claim keys for claiming one step. Claiming the last step also
 * pays the all-done bonus, so a player never has to look for a second tap.
 */
export function planFirstStepClaim(
  step: FirstStepId,
  input: { progress: FirstStepsProgress; claimed: readonly string[]; createdAt: Date; now: Date },
): FirstStepClaimPlan {
  if (!isNewcomer(input.createdAt, input.now)) return { ok: false, reason: 'NOT_NEWCOMER' };
  if (!input.progress[step]) return { ok: false, reason: 'NOT_DONE' };
  const claimed = new Set(input.claimed);
  if (claimed.has(step)) return { ok: false, reason: 'ALREADY_CLAIMED' };
  claimed.add(step);
  const claims = [step as string];
  let coins = FIRST_STEP_REWARD;
  if (
    !claimed.has(FIRST_STEPS_BONUS_CLAIM) &&
    // Leaving the guild or trading the favorite away afterwards does not undo a step.
    FIRST_STEP_IDS.every((id) => claimed.has(id))
  ) {
    claims.push(FIRST_STEPS_BONUS_CLAIM);
    coins += FIRST_STEPS_COMPLETE_BONUS;
  }
  return { ok: true, coins, claims };
}
