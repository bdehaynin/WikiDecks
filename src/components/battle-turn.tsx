'use client';

import { focusFirstItem, moveInMenu } from '@/components/keyboard-groups';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Clock, MoreHorizontal, Shield, Swords } from 'lucide-react';
import { Reaction } from '@/components/battle-reactions';
import { cn } from '@/lib/cn';
import { formatTimeLeft } from '@/lib/leaderboard-hints';
import type { BattleView } from '@/lib/wiki-battle';
import { BATTLE_DECK_CARDS } from '@/lib/wiki-battle';

type Player = BattleView['players'][number];

/**
 * Time left for the current move, from the server clock, ticking locally.
 * Turns amber in the last hour so nobody loses a battle to the clock unaware.
 */
export function TurnClock({
  expiresAt,
  serverTime,
  className,
}: {
  expiresAt: string;
  serverTime: number;
  className?: string;
}) {
  const deadline = new Date(expiresAt).getTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const offset = serverTime - Date.now();
    const tick = () => setNow(Date.now() + offset);
    tick();
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, [serverTime]);
  if (now === null) return null;
  const left = Math.max(0, deadline - now);
  const urgent = left < 60 * 60 * 1000;
  return (
    <span
      title={`Ends ${new Date(expiresAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}`}
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium tabular-nums',
        urgent
          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
          : 'bg-surface-sunken text-ink-secondary',
        className,
      )}
    >
      <Clock className="h-3.5 w-3.5" aria-hidden />
      {formatTimeLeft(left)} left
    </span>
  );
}

/** Says whose move it is, in one line at the top of a running battle. */
export function TurnBanner({
  view,
  userId,
  defenseHeld = false,
}: {
  view: BattleView;
  userId: string;
  /** The last hit is still on screen: the next defense has not come up yet. */
  defenseHeld?: boolean;
}) {
  const other = view.players.find((p) => p.id !== userId);
  const pending = view.pending;
  let tone: 'act' | 'defend' | 'wait';
  let text: string;
  if (pending && pending.attackerId !== userId && defenseHeld) {
    tone = 'wait';
    text = `${other?.username ?? 'Your opponent'} attacks next`;
  } else if (pending && pending.attackerId !== userId) {
    tone = 'defend';
    text = `Defend now: ${pending.total} ${pending.total === 1 ? 'question' : 'questions'}`;
  } else if (pending) {
    tone = 'wait';
    text = `Waiting for ${other?.username ?? 'your opponent'} to defend`;
  } else if (view.turnUserId === userId) {
    tone = 'act';
    text = 'Your turn: choose a card to attack';
  } else {
    tone = 'wait';
    text = `Waiting for ${other?.username ?? 'your opponent'} to attack`;
  }
  const Icon = tone === 'defend' ? Shield : Swords;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 ring-1 ring-inset',
        tone === 'act' &&
          'bg-emerald-500/10 text-emerald-800 ring-emerald-500/30 dark:text-emerald-200',
        tone === 'defend' && 'bg-red-500/10 text-red-800 ring-red-500/30 dark:text-red-200',
        tone === 'wait' && 'bg-surface-sunken text-ink-secondary ring-surface-border',
      )}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden />
      {/* Without the clock, which would repeat the line every time it changes. */}
      <p role="status" className="flex-1 font-semibold max-sm:text-sm">
        {text}
      </p>
      <TurnClock expiresAt={view.expiresAt} serverTime={view.serverTime} />
    </div>
  );
}

/** Green above half, amber above a quarter, red below. */
export function hpTone(hp: number, maxHp: number): string {
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio > 0.5) return 'bg-emerald-400';
  if (ratio > 0.25) return 'bg-amber-400';
  return 'bg-red-500';
}

/**
 * One player's HP, with the cards they can still attack with. When the HP
 * drops, the panel shakes once and the damage floats up from the bar.
 */
export function HpPanel({
  player,
  isYou,
  finished = false,
  reaction,
}: {
  player: Player;
  isYou: boolean;
  finished?: boolean;
  /** What they think of the last turn: a place in PARTY_REACTIONS. */
  reaction?: number;
}) {
  const previous = useRef(player.hp);
  const [hit, setHit] = useState<{ key: number; damage: number } | null>(null);
  useEffect(() => {
    const damage = previous.current - player.hp;
    previous.current = player.hp;
    if (damage > 0) setHit((current) => ({ key: (current?.key ?? 0) + 1, damage }));
  }, [player.hp]);
  const left = Math.max(0, BATTLE_DECK_CARDS - player.used.length);
  const width = player.maxHp ? (player.hp / player.maxHp) * 100 : 0;
  return (
    <section key={hit?.key ?? 0} className={cn('panel relative p-3 sm:p-4', hit && 'battle-hit')}>
      {/* The same layout for both players. On a phone the name sits above the HP, as side by side
          they share half the screen and the HP left the name a letter or two; from sm up, one line.
          A long name shortens, the HP never wraps. */}
      <div className="mb-2 flex flex-col gap-0.5 sm:mb-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
        {/* No higher with a reaction than without: the bars below must not move. */}
        <span className="flex h-5 min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm text-ink-secondary">
            {isYou ? 'You' : player.username}
          </span>
          <Reaction key={reaction} of={reaction} />
        </span>
        <span className="shrink-0 whitespace-nowrap font-mono text-xs text-ink sm:text-sm">
          {player.hp.toLocaleString('en-US')} / {player.maxHp.toLocaleString('en-US')} HP
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`${player.username} HP`}
        aria-valuenow={player.hp}
        aria-valuemin={0}
        aria-valuemax={player.maxHp}
        className="h-2.5 overflow-hidden rounded-full bg-black/40"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width,background-color] duration-700 ease-out',
            hpTone(player.hp, player.maxHp),
          )}
          style={{ width: `${width}%` }}
        />
      </div>
      {finished ? null : (
        <p className="mt-2 text-xs text-ink-muted">
          {left === 0
            ? 'All cards have attacked'
            : `${left} of ${BATTLE_DECK_CARDS} cards left to attack`}
        </p>
      )}
      {hit ? (
        <span
          aria-hidden
          className="battle-damage-pop pointer-events-none absolute -top-3 right-3 z-10 rounded-full bg-red-600 px-2.5 py-0.5 font-mono text-sm font-extrabold text-white shadow-lg"
        >
          −{hit.damage.toLocaleString('en-US')}
        </span>
      ) : null}
    </section>
  );
}

/** The latest turn in one sentence, for screen readers. */
export function turnResult(view: BattleView, userId: string): string {
  const last = view.history.at(-1);
  if (!last) return '';
  const name = (id: string) =>
    id === userId ? 'You' : (view.players.find((p) => p.id === id)?.username ?? 'Your opponent');
  const question = last.attackerId === userId ? undefined : last.review?.at(-1);
  const answer = question
    ? `${question.correct ? 'Right' : question.chosen ? 'Wrong' : 'Out of time'}: the answer was ${question.answer}. `
    : '';
  const damage =
    last.damage > 0 ? `${last.damage.toLocaleString('en-US')} HP lost` : 'attack blocked';
  return `${answer}${name(last.defenderId)} defended ${last.correct} of ${last.total}, ${damage}.`;
}

/**
 * The latest turn, as a small result card that eases in each time a turn
 * resolves: who attacked with what, how the defense went, and the damage.
 */
export function TurnImpact({ view, userId }: { view: BattleView; userId: string }) {
  const last = view.history.at(-1);
  if (!last) return null;
  const name = (id: string) => view.players.find((p) => p.id === id)?.username ?? 'Your opponent';
  const youAttacked = last.attackerId === userId;
  const attacker = youAttacked ? 'You' : name(last.attackerId);
  const defender = last.defenderId === userId ? 'you' : name(last.defenderId);
  const perfect = last.correct === last.total;
  // Your last answer ends the turn at once, so its result is shown here.
  const question = youAttacked ? undefined : last.review?.at(-1);
  return (
    <div
      key={view.history.length}
      className="battle-impact-in flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-surface-sunken p-4"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs uppercase tracking-widest text-ink-muted">
          Turn {view.history.length}
        </p>
        <p className="mt-1 text-sm text-ink-body">
          {attacker} attacked with <strong className="text-ink">{last.card.title}</strong>.{' '}
          {perfect
            ? `${defender === 'you' ? 'You' : defender} answered every question: no damage.`
            : `${defender === 'you' ? 'You' : defender} defended ${last.correct}/${last.total}.`}
        </p>
        {question ? (
          <p className="mt-1 text-sm text-ink-secondary">
            {question.correct
              ? 'Right: '
              : question.chosen
                ? 'Wrong. The answer was '
                : 'Out of time. The answer was '}
            <strong className="text-ink">{question.answer}</strong>
          </p>
        ) : null}
      </div>
      <strong
        className={cn(
          'whitespace-nowrap font-mono text-xl font-extrabold sm:text-2xl',
          last.damage > 0
            ? youAttacked
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-red-600 dark:text-red-300'
            : 'text-ink-muted',
        )}
      >
        {last.damage > 0 ? `−${last.damage.toLocaleString('en-US')} HP` : 'Blocked'}
      </strong>
    </div>
  );
}

/** A quiet "more" menu for actions that should not sit beside the title. */
export function BattleMenu({
  onForfeit,
  opponent,
}: {
  onForfeit: () => void;
  /** Left out against a player run by the game, who reads no messages. */
  opponent?: { id: string; username: string };
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className="btn-ghost p-2"
        aria-label="Battle options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </button>
      {open ? (
        <div
          ref={focusFirstItem}
          role="menu"
          onKeyDown={moveInMenu}
          className="absolute right-0 top-full z-30 mt-1 min-w-[11rem] rounded-xl border border-surface-border bg-surface-raised p-1 shadow-lg"
        >
          {opponent ? (
            <Link
              prefetch={false}
              href={`/messages?with=${encodeURIComponent(opponent.id)}`}
              role="menuitem"
              className="block max-w-[16rem] truncate rounded-lg px-3 py-2 text-sm text-ink hover:bg-surface-sunken"
            >
              Message {opponent.username}
            </Link>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="w-full rounded-lg px-3 py-2 text-left text-sm text-red-600 hover:bg-red-500/10 dark:text-red-300"
            onClick={() => {
              setOpen(false);
              onForfeit();
            }}
          >
            Forfeit battle
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** True for two minutes after each change in the battle: a turn can take a day. */
export function useRecentChange(signature: string): boolean {
  const [recent, setRecent] = useState(true);
  useEffect(() => {
    setRecent(true);
    const timer = setTimeout(() => setRecent(false), 2 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [signature]);
  return recent;
}
