'use client';

/**
 * components/first-visit-guide.tsx
 * ---------------------------------------------------------------------------
 * The guide strip a brand-new player follows: open a pack, play a quick
 * match, look at the Auction House. It sits where the first-steps strip
 * sits on the Packs page (and stands in for it while the guide runs), and at
 * the top of Battle and the Auction House. It is never a modal, so it does
 * not compete with the install sheet or the notifications sheet, and it
 * hides while a pack is being revealed. "Skip" ends it for good on this
 * device.
 *
 * The control a step is about (Open, Quick match) is highlighted through a
 * `data-guide-active` attribute on <html>, matched in globals.css, so the
 * highlight does not depend on when that control mounts.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ArrowRight, Compass, X } from 'lucide-react';

import { getFirstSteps } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import type { FirstStepsView } from '@/lib/first-steps';
import {
  FIRST_VISIT_STAGES,
  firstVisitCopy,
  firstVisitStage,
  firstVisitStep,
  firstVisitStorageKey,
  parseFirstVisitMemory,
  type FirstVisitMemory,
  type FirstVisitPage,
  type FirstVisitStage,
} from '@/lib/first-visit-guide';

import { useToast } from './toast-provider';

const FIRST_VISIT_EVENT = 'wikidecks:first-visit';
const STAGE_LABELS: Record<FirstVisitStage, string> = {
  pack: 'Pack',
  battle: 'Battle',
  market: 'Market',
};

function readMemory(userId: string): FirstVisitMemory {
  try {
    return parseFirstVisitMemory(window.localStorage.getItem(firstVisitStorageKey(userId)));
  } catch {
    return {};
  }
}

/** Remember guide progress on this device and tell every mounted strip. */
export function updateFirstVisitMemory(userId: string, patch: FirstVisitMemory): void {
  try {
    const next = { ...readMemory(userId), ...patch };
    window.localStorage.setItem(firstVisitStorageKey(userId), JSON.stringify(next));
  } catch {
    // Private mode or a full storage: the guide simply does not advance here.
  }
  window.dispatchEvent(new Event(FIRST_VISIT_EVENT));
}

/** This device's guide memory for the signed-in player; null until it is read. */
export function useFirstVisitMemory(): { userId: string | null; memory: FirstVisitMemory | null } {
  const { data } = useSession();
  const userId = data?.user?.id ?? null;
  const [memory, setMemory] = useState<FirstVisitMemory | null>(null);

  useEffect(() => {
    if (!userId) return;
    const sync = () => setMemory(readMemory(userId));
    sync();
    window.addEventListener(FIRST_VISIT_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FIRST_VISIT_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [userId]);

  return { userId, memory: userId ? memory : null };
}

/** The guide stage for a first-steps view, or null when no guide runs. */
export function stageForView(
  view: FirstStepsView,
  memory: FirstVisitMemory,
): FirstVisitStage | null {
  const done = (id: string) => view.steps.some((step) => step.id === id && step.done);
  return firstVisitStage({
    newcomer: view.visible,
    hasCard: done('open_pack'),
    wonBattle: done('win_battle'),
    pastFirstPack:
      view.steps.some((step) => step.claimed || (step.id !== 'open_pack' && step.done)) ||
      view.bonusClaimed,
    // No quick match to send them to: straight to the Auction House.
    memory: view.quickMatch === false ? { ...memory, battled: true } : memory,
  });
}

/**
 * Battle and the Auction House: shown only once the guide has started on
 * this device, so other players never pay for the extra request.
 */
export function FirstVisitGuide({ page }: { page: Exclude<FirstVisitPage, 'pack'> }) {
  const { userId, memory } = useFirstVisitMemory();
  const [view, setView] = useState<FirstStepsView | null>(null);
  const running = Boolean(memory?.started && !memory.done);

  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    getFirstSteps()
      .then((next) => {
        if (!cancelled) setView(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [running]);

  if (!userId || !memory || !running || !view) return null;
  const stage = stageForView(view, memory);
  if (!stage) return null;
  return <FirstVisitStrip userId={userId} stage={stage} page={page} className="mb-0" />;
}

export function FirstVisitStrip({
  userId,
  stage,
  page,
  className,
}: {
  userId: string;
  stage: FirstVisitStage;
  page: FirstVisitPage;
  className?: string;
}) {
  const { notify } = useToast();
  const copy = firstVisitCopy(stage, page);
  const step = firstVisitStep(stage);

  useEffect(() => {
    if (!copy.target) return;
    const root = document.documentElement;
    root.dataset.guideActive = copy.target;
    return () => {
      if (root.dataset.guideActive === copy.target) delete root.dataset.guideActive;
    };
  }, [copy.target]);

  const skip = useCallback(() => updateFirstVisitMemory(userId, { done: true }), [userId]);
  const finish = useCallback(() => {
    updateFirstVisitMemory(userId, { done: true });
    notify("You're all set. First steps on the Packs page pay WikiCoins as you play.", 'success');
  }, [userId, notify]);

  return (
    <section
      aria-label="Getting started"
      data-first-visit-guide=""
      className={cn(
        'mb-3 overflow-hidden rounded-2xl border border-blue-200 bg-surface shadow-sm dark:border-blue-400/30',
        // The reveal needs the whole screen; the guide comes back after it.
        '[body:has([data-pack-reveal])_&]:hidden',
        className,
      )}
    >
      <div className="flex items-start gap-3 px-4 py-2.5 sm:items-center">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300 sm:mt-0">
          <Compass className="h-4 w-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-accent">
            Step {step} of {FIRST_VISIT_STAGES.length}
          </p>
          <p className="text-sm font-bold text-ink">{copy.title}</p>
          <p className="text-xs text-ink-secondary">{copy.body}</p>
          {copy.action ? (
            <div className="mt-2 sm:hidden">
              <GuideAction action={copy.action} onFinish={finish} />
            </div>
          ) : null}
        </div>
        <StepTrack current={stage} />
        {copy.action ? (
          <div className="hidden shrink-0 sm:block">
            <GuideAction action={copy.action} onFinish={finish} />
          </div>
        ) : null}
        <button
          type="button"
          onClick={skip}
          aria-label="Skip the guide"
          title="Skip the guide"
          className="-mr-1 grid h-7 w-7 shrink-0 place-items-center rounded-full text-ink-secondary transition hover:bg-surface-sunken hover:text-ink"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </section>
  );
}

function GuideAction({
  action,
  onFinish,
}: {
  action: NonNullable<ReturnType<typeof firstVisitCopy>['action']>;
  onFinish: () => void;
}) {
  const className =
    'inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-blue-500';
  if (action.kind === 'finish') {
    return (
      <button type="button" onClick={onFinish} className={className}>
        {action.label}
      </button>
    );
  }
  return (
    <Link href={action.href} className={className}>
      {action.label}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </Link>
  );
}

function StepTrack({ current }: { current: FirstVisitStage }) {
  const currentIndex = FIRST_VISIT_STAGES.indexOf(current);
  return (
    <ol className="hidden shrink-0 items-center gap-1.5 md:flex" aria-hidden>
      {FIRST_VISIT_STAGES.map((stage, index) => (
        <li key={stage} className="flex flex-col items-center gap-1">
          <span
            className={cn(
              'h-1.5 w-9 rounded-full',
              index <= currentIndex
                ? 'bg-blue-500'
                : 'bg-surface-sunken ring-1 ring-inset ring-surface-border',
            )}
          />
          <span
            className={cn(
              'text-[10px] font-semibold',
              index === currentIndex ? 'text-ink' : 'text-ink-secondary',
            )}
          >
            {STAGE_LABELS[stage]}
          </span>
        </li>
      ))}
    </ol>
  );
}
