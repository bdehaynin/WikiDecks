'use client';

/**
 * components/first-steps-list.tsx
 * ---------------------------------------------------------------------------
 * The one list a new player follows, on Packs and Battle. Closed, it is one
 * line: the next step, or the reward just earned with its Collect button.
 * Opened, it lists the four steps. Finishing all four pays a bonus with the
 * last claim. The player can hide it at any time.
 *
 * The control the next step needs (the pack, Quick match) is highlighted
 * through a `data-guide-active` attribute on <html>, matched in globals.css,
 * so the highlight does not depend on when that control mounts.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ArrowRight, Check, ChevronDown, Coins, Compass, Loader2, X } from 'lucide-react';

import { claimFirstStep, dismissFirstSteps, errorMessage, getFirstSteps } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { DISCORD_URL } from '@/lib/community';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import {
  nextStep,
  stepTarget,
  type FirstStepId,
  type FirstStepView,
  type FirstStepsPage,
  type FirstStepsView,
} from '@/lib/first-steps';
import { PACK_FINISHED_EVENT } from '@/lib/pwa';

import { claimOrigin, flyCoins } from './coin-flight';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

export function FirstSteps({ page }: { page: FirstStepsPage }) {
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

  // Once it is finished, hidden or too late, it stays so: nothing more to ask.
  const over = view !== null && !view.visible;
  useEffect(() => {
    if (status === 'authenticated' && !over) void refresh();
  }, [status, over, refresh]);

  // A finished pack completes the first step.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const onPackFinished = () => void refresh();
    window.addEventListener(PACK_FINISHED_EVENT, onPackFinished);
    return () => window.removeEventListener(PACK_FINISHED_EVENT, onPackFinished);
  }, [status, refresh]);

  if (status !== 'authenticated' || !view?.visible) return null;
  return <FirstStepsPanel view={view} page={page} onChange={change} />;
}

export function FirstStepsPanel({
  view,
  page,
  onChange,
}: {
  view: FirstStepsView;
  page: FirstStepsPage;
  onChange: (view: FirstStepsView | null) => void;
}) {
  const { setCoins } = usePlayer();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<FirstStepId | 'hide' | null>(null);
  const total = view.steps.length;
  const earned = view.steps.find((step) => step.done && !step.claimed) ?? null;
  const next = nextStep(view);
  const target = stepTarget(view, page);

  useEffect(() => {
    if (!target) return;
    const root = document.documentElement;
    root.dataset.guideActive = target;
    return () => {
      if (root.dataset.guideActive === target) delete root.dataset.guideActive;
    };
  }, [target]);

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

  const current = earned ?? next;

  return (
    <section
      aria-label="First steps"
      // While it points at a control on this page, no other prompt may open over it.
      data-first-visit-guide={target ? '' : undefined}
      className={cn(
        'overflow-hidden rounded-2xl border border-blue-200 bg-surface shadow-sm dark:border-blue-400/30',
        page === 'pack' && 'mb-3',
        // The reveal needs the whole screen; the list comes back after it.
        '[body:has([data-pack-reveal])_&]:hidden',
      )}
    >
      <div className="flex items-center gap-2 py-1.5 pl-1.5 pr-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
            <Compass className="h-3.5 w-3.5" aria-hidden />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-ink-secondary">
            <span className="font-bold text-ink-accent">
              {view.doneCount}/{total}
            </span>
            <span className="sr-only"> first steps done.</span>{' '}
            <span className="font-semibold text-ink">{current?.title}</span>
          </span>
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 text-ink-secondary transition', open && 'rotate-180')}
            aria-hidden
          />
        </button>
        {open ? null : earned ? (
          <CollectButton
            step={earned}
            busy={busy !== null}
            loading={busy === earned.id}
            onClaim={() => void claim(earned.id)}
          />
        ) : next && !target ? (
          <Link
            href={next.href}
            className="tap-area relative inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-600 px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:bg-blue-500"
          >
            {next.cta}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        ) : null}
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
                  <CollectButton
                    step={step}
                    busy={busy !== null}
                    loading={busy === step.id}
                    onClaim={() => void claim(step.id)}
                  />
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
          {DISCORD_URL ? (
            <p className="mt-2 px-2 text-xs text-ink-secondary">
              Questions?{' '}
              <a
                href={DISCORD_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-ink-accent underline underline-offset-2"
              >
                Join the Discord
              </a>
            </p>
          ) : null}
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

function CollectButton({
  step,
  busy,
  loading,
  onClaim,
}: {
  step: FirstStepView;
  busy: boolean;
  loading: boolean;
  onClaim: () => void;
}) {
  return (
    <button
      type="button"
      data-claim-origin={`first-step:${step.id}`}
      onClick={onClaim}
      disabled={busy}
      className="tap-area relative inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      ) : (
        <Coins className="h-3.5 w-3.5" aria-hidden />
      )}
      Collect {step.reward}
    </button>
  );
}
