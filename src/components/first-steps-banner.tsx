'use client';

/**
 * components/first-steps-banner.tsx
 * ---------------------------------------------------------------------------
 * A slim "First steps" strip for new accounts. Collapsed it is one line with
 * a progress count; opened it lists four short goals, each with a link to
 * the right page and a small coin reward once done. Finishing all four pays
 * a bonus with the last claim. The player can hide it at any time.
 *
 * While a brand-new player has not opened a pack yet, the first-visit guide
 * pill takes this slot instead, so the Packs page never shows both.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Check, ChevronDown, Coins, Loader2, Sparkles, X } from 'lucide-react';

import { claimFirstStep, dismissFirstSteps, errorMessage, getFirstSteps } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import type { FirstStepId, FirstStepsView } from '@/lib/first-steps';
import { PACK_FINISHED_EVENT } from '@/lib/pwa';

import {
  FirstVisitStrip,
  stageForView,
  updateFirstVisitMemory,
  useFirstVisitMemory,
} from './first-visit-guide';

import { claimOrigin, flyCoins } from './coin-flight';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

export function FirstStepsBanner() {
  const { data: session, status } = useSession();
  const playerId = session?.user?.id;
  // As it was on the last visit, so it does not push the packs down on each return.
  const [view, setView] = useState(() => lastAnswer<FirstStepsView>('first-steps', playerId));
  const change = useCallback(
    (next: FirstStepsView | null) => {
      setView(next);
      keepAnswer('first-steps', playerId, next);
    },
    [playerId],
  );

  const refresh = useCallback(async () => {
    try {
      change(await getFirstSteps());
    } catch {
      // A nudge, never a gate: stay hidden if it can't load, or as it was.
    }
  }, [change]);

  const { userId, memory } = useFirstVisitMemory();

  useEffect(() => {
    if (status === 'authenticated') void refresh();
  }, [status, refresh]);

  // A finished pack completes the guide's first step and the checklist's.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const onPackFinished = () => void refresh();
    window.addEventListener(PACK_FINISHED_EVENT, onPackFinished);
    return () => window.removeEventListener(PACK_FINISHED_EVENT, onPackFinished);
  }, [status, refresh]);

  const guideStage = view && memory ? stageForView(view, memory) : null;
  useEffect(() => {
    if (userId && guideStage && !memory?.started) updateFirstVisitMemory(userId, { started: true });
  }, [userId, guideStage, memory?.started]);

  if (status !== 'authenticated' || !view || !memory) return null;
  // The Packs page keeps only the guide's own step: "open your first pack".
  // The next steps live on Battle and the Auction House, and here the
  // one-line checklist stands in for them, so the packs never move down.
  if (userId && guideStage === 'pack')
    return <FirstVisitStrip userId={userId} stage={guideStage} page="pack" />;
  if (!view.visible) return null;
  return <FirstStepsPanel view={view} onChange={change} />;
}

export function FirstStepsPanel({
  view,
  onChange,
}: {
  view: FirstStepsView;
  onChange: (view: FirstStepsView | null) => void;
}) {
  const { setCoins } = usePlayer();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<FirstStepId | 'hide' | null>(null);
  const total = view.steps.length;
  const toClaim = view.steps.filter((step) => step.done && !step.claimed).length;

  async function claim(step: FirstStepId) {
    setBusy(step);
    const origin = claimOrigin(`first-step:${step}`);
    try {
      const result = await claimFirstStep(step);
      setCoins(result.coins);
      flyCoins(origin);
      notify(`+${result.reward} WikiCoins`, 'success');
      onChange(result.view);
    } catch (error) {
      notify(errorMessage(error, 'Something went wrong. Please try again.'), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function hide() {
    setBusy('hide');
    try {
      await dismissFirstSteps();
      onChange(null);
    } catch (error) {
      notify(errorMessage(error, 'Something went wrong. Please try again.'), 'error');
      setBusy(null);
    }
  }

  return (
    <section
      aria-label="First steps"
      className="mb-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-surface shadow-sm"
    >
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-ink">
              First steps · {view.doneCount} of {total}
            </span>
            <span className="block truncate text-xs text-ink-secondary">
              {toClaim > 0
                ? `${toClaim} reward${toClaim === 1 ? '' : 's'} ready to collect`
                : `Earn WikiCoins, plus ${view.bonus} for finishing`}
            </span>
          </span>
          <ProgressDots done={view.doneCount} total={total} />
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 text-ink-secondary transition', open && 'rotate-180')}
            aria-hidden
          />
        </button>
      </div>

      {open ? (
        <div className="border-t border-[var(--border)] px-4 pb-3 pt-2">
          <ol className="space-y-1.5">
            {view.steps.map((step) => (
              <li
                key={step.id}
                className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-sunken"
              >
                <span
                  className={cn(
                    'grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold',
                    step.done
                      ? 'bg-blue-500 text-white'
                      : 'bg-surface-sunken text-ink-secondary ring-1 ring-inset ring-surface-border',
                  )}
                  aria-hidden
                >
                  {step.done ? <Check className="h-3.5 w-3.5" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block text-sm font-semibold',
                      step.claimed ? 'text-ink-secondary' : 'text-ink',
                    )}
                  >
                    {step.title}
                  </span>
                  <span className="block text-xs text-ink-secondary">{step.hint}</span>
                </span>
                {step.claimed ? (
                  <span className="text-xs font-semibold text-ink-secondary">Collected</span>
                ) : step.done ? (
                  <button
                    type="button"
                    data-claim-origin={`first-step:${step.id}`}
                    onClick={() => void claim(step.id)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
                  >
                    {busy === step.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Coins className="h-3.5 w-3.5" aria-hidden />
                    )}
                    Collect {step.reward}
                  </button>
                ) : (
                  <Link
                    href={step.href}
                    className="rounded-full px-3 py-1 text-xs font-bold text-ink-accent ring-1 ring-inset ring-blue-200 transition hover:bg-blue-50"
                  >
                    {step.cta}
                  </Link>
                )}
              </li>
            ))}
          </ol>
          <div className="mt-2 flex items-center justify-between gap-3 px-2">
            <p className="text-xs text-ink-secondary">
              {view.bonusClaimed
                ? 'Finishing bonus collected.'
                : `Collect all four for a ${view.bonus}-coin bonus.`}
            </p>
            <button
              type="button"
              onClick={() => void hide()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1 text-xs font-semibold text-ink-secondary transition hover:text-ink disabled:opacity-60"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              Hide
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ProgressDots({ done, total }: { done: number; total: number }) {
  return (
    <span className="hidden shrink-0 items-center gap-1 sm:flex" aria-hidden>
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={cn(
            'h-1.5 w-5 rounded-full',
            index < done
              ? 'bg-blue-500'
              : 'bg-surface-sunken ring-1 ring-inset ring-surface-border',
          )}
        />
      ))}
    </span>
  );
}
