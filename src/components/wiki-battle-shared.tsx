'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Check, Flame, Link2, Loader2, X } from 'lucide-react';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { cn } from '@/lib/cn';
import { usePictureFailed } from '@/components/use-picture-failed';
import { useToast } from '@/components/toast-provider';
import type { BattleCard } from '@/lib/wiki-battle';
import { ApiError } from '@/lib/api-client';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { RARITY_LABELS } from '@/lib/scoring';
import { battleAttack } from '@/lib/linked-cards';
import { formatCount } from '@/lib/format';
import { artworkMonogram } from '@/lib/card-monogram';

export function useBattleResource<T>(
  read: () => Promise<T>,
  live: boolean,
  authenticated: boolean,
  intervalMs = 2000,
  idleAfterMs?: number,
) {
  const [view, setView] = useState<T | null>(null);
  const [error, setError] = useState('');
  // Nothing at this address: asking again cannot help.
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const working = useRef(false);
  const { notify } = useToast();
  const load = useCallback(async () => {
    if (working.current) return;
    const current = ++version.current;
    try {
      const next = await read();
      if (current === version.current) {
        setView(next);
        setError('');
        setMissing(false);
      }
    } catch (cause) {
      if (current === version.current) {
        setError(cause instanceof Error ? cause.message : 'Could not load battle.');
        setMissing(cause instanceof ApiError && [400, 404].includes(cause.status));
      }
    }
  }, [read]);
  useVisiblePolling(load, intervalMs, live && authenticated && !missing, idleAfterMs);
  const act = async (update: () => Promise<T>) => {
    if (working.current) return;
    working.current = true;
    const current = ++version.current;
    setBusy(true);
    try {
      const next = await update();
      if (current === version.current) {
        setView(next);
        setError('');
      }
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Could not update battle.');
      working.current = false;
      await load();
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return { view, error, missing, busy, act, load };
}

export function BattleGate({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  if (status === 'loading') return <LoadingBattle />;
  if (status !== 'authenticated')
    return (
      <div className="panel space-y-4 p-8 text-center">
        <p className="text-ink-secondary">Sign in to challenge friends and join group battles.</p>
        <Link href="/login?callbackUrl=/battle" className="btn-primary">
          Sign in
        </Link>
      </div>
    );
  return children;
}

export function LoadingBattle() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="panel flex h-48 items-center justify-center text-ink-muted"
    >
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
      <span className="sr-only">Loading battle…</span>
    </div>
  );
}

export function BattleCardFace({
  card,
  selected = false,
  compact = false,
}: {
  card: Omit<BattleCard, 'snippet'>;
  selected?: boolean;
  /** Three across on a phone: shorter art, stats on two lines. */
  compact?: boolean;
}) {
  const [blur] = useArtworkBlur();
  const [words] = useBlockedWords();
  const blurred =
    blur &&
    (card.isSensitive || matchesBlockedWords(words, card.title, ...(card.categories ?? [])));
  const { failed, picture } = usePictureFailed(card.image);
  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border bg-surface-sunken text-left',
        compact && 'h-full',
        selected ? 'border-emerald-400' : 'border-surface-border',
      )}
    >
      {card.image && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- Wikimedia artwork URL
        <img
          {...picture}
          src={card.image}
          alt=""
          draggable={false}
          className={cn(
            'w-full object-cover',
            compact ? 'aspect-[4/3] sm:aspect-auto sm:h-28' : 'h-28',
            blurred && 'scale-110 blur-[8px]',
          )}
        />
      ) : (
        <div
          className={cn(
            'flex items-center justify-center bg-blue-500/10 text-3xl text-blue-700 dark:text-blue-300',
            compact ? 'aspect-[4/3] sm:aspect-auto sm:h-28' : 'h-28',
          )}
        >
          {artworkMonogram(card.title)}
        </div>
      )}
      <div className={cn('space-y-1', compact ? 'p-2 sm:p-3' : 'p-3')}>
        <p
          className={cn(
            'flex items-center gap-1 font-semibold text-ink',
            compact && 'text-xs sm:text-base',
          )}
        >
          <span className={compact ? 'line-clamp-2 break-words max-sm:min-h-[2lh]' : 'truncate'}>
            {card.title}
          </span>
          {card.trending ? <TrendingFlame /> : null}
        </p>
        <p
          className={cn(
            'flex items-center justify-between gap-2 text-[10px] uppercase tracking-widest text-ink-muted',
            compact && 'flex-wrap gap-x-2 gap-y-0.5 tracking-wide sm:tracking-widest',
          )}
        >
          <span className="truncate">{RARITY_LABELS[card.rarity] ?? card.rarity}</span>
          {card.linked ? (
            <span
              className="inline-flex items-center gap-0.5 normal-case tracking-normal text-violet-700 dark:text-violet-300"
              title="Linked on Wikipedia to another card in this deck: +10% attack"
            >
              <Link2 className="h-3 w-3" aria-hidden />
              Linked +10%
            </span>
          ) : null}
        </p>
        <div
          className={cn(
            'flex justify-between font-mono text-xs',
            compact && 'flex-col text-[11px] sm:flex-row sm:text-xs',
          )}
        >
          <span className="text-red-700 dark:text-red-300">
            {battleAttack(card).toLocaleString('en-US')} ATK
          </span>
          <span className="text-blue-700 dark:text-blue-300">
            {card.def.toLocaleString('en-US')} DEF
          </span>
        </div>
      </div>
    </div>
  );
}

export function QuizOptions({
  options,
  chosen,
  correct,
  disabled,
  onAnswer,
  counts,
}: {
  options: readonly string[];
  chosen: number | null;
  correct?: number;
  disabled: boolean;
  onAnswer: (index: number) => void;
  counts?: number[];
}) {
  // The letter shown on each answer, or its number, picks it from the keyboard.
  const pick = useRef(onAnswer);
  pick.current = onAnswer;
  const count = options.length;
  useEffect(() => {
    if (disabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select'))
        return;
      // A window open over the question, such as Forfeit, keeps its keys.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const key = event.key.toLowerCase();
      if (key.length !== 1) return;
      const index = key >= '1' && key <= '9' ? Number(key) - 1 : key.charCodeAt(0) - 97;
      if (index >= 0 && index < count) pick.current(index);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disabled, count]);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {options.map((option, i) => (
        <button
          type="button"
          key={i}
          disabled={disabled}
          onClick={() => onAnswer(i)}
          aria-pressed={chosen === i}
          aria-label={`${String.fromCharCode(65 + i)}. ${option}${counts ? `, ${formatCount(counts[i] ?? 0, 'vote')}` : ''}`}
          className={cn(
            'flex min-h-16 items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors disabled:cursor-default',
            correct === i
              ? 'border-green-500 bg-green-500/20 text-green-800 motion-safe:animate-answer-pop dark:text-green-100'
              : correct !== undefined && chosen === i
                ? 'border-red-400 bg-red-500/20 text-red-800 dark:text-red-100'
                : chosen === i
                  ? 'border-blue-400 bg-blue-500/20 text-blue-900 dark:text-white'
                  : 'border-surface-border bg-surface-sunken text-ink-body enabled:hover:border-blue-400',
          )}
        >
          <span className="font-mono text-xs opacity-60">{String.fromCharCode(65 + i)}</span>
          <span className="flex-1">{option}</span>
          {correct === i ? (
            <Check className="h-5 w-5 shrink-0 text-green-600 dark:text-green-300" aria-hidden />
          ) : correct !== undefined && chosen === i ? (
            <X className="h-5 w-5 shrink-0 text-red-600 dark:text-red-300" aria-hidden />
          ) : null}
          {counts ? (
            <span className="font-mono text-xs">{formatCount(counts[i] ?? 0, 'vote')}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/** Small flame for an article Wikipedia readers opened most today. */
export function TrendingFlame({ className }: { className?: string }) {
  return (
    <span
      title="Trending on Wikipedia today: a win with it pays a little extra"
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-full bg-orange-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-700 ring-1 ring-inset ring-orange-500/30 dark:text-orange-300',
        className,
      )}
    >
      <Flame className="h-3 w-3" aria-hidden />
      <span>Trending</span>
    </span>
  );
}
