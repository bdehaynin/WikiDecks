'use client';

import { useEffect, type ReactNode } from 'react';

import { cn } from '@/lib/cn';
import type { LeaderboardScope } from '@/lib/leaderboard-hints';

import { LoadError } from './load-error';
import { PanelLoading } from './page-loading';
import type { Loadable } from './use-board';
import { useKeptPlace } from './use-kept-place';

/** A board once it has loaded, its error with a way to try again, or a spinner. */
export function Loaded<T>({
  state,
  children,
}: {
  state: Loadable<T> | null;
  children: (data: T) => ReactNode;
}) {
  if (state?.status === 'ok') return <>{children(state.data)}</>;
  if (state?.status === 'error') {
    return <LoadError message={state.error} onRetry={state.retry} />;
  }
  return <PanelLoading />;
}

/** The bar behind a small two-way switch inside a board, and one choice in it. */
export const SWITCH =
  'inline-flex rounded-lg bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border';
export function switchOption(active: boolean): string {
  return cn(
    'rounded-md px-3 py-1.5 text-xs max-xl:py-2.5 max-[389px]:px-2',
    active
      ? 'bg-surface font-semibold text-ink shadow-sm'
      : 'font-medium text-ink-muted hover:text-ink',
  );
}

const SCOPES: Array<[LeaderboardScope, string]> = [
  ['everyone', 'Everyone'],
  ['friends', 'Friends'],
];

/** Everyone, or the player and their friends. Kept on return with Back. */
export function ScopeSwitch({
  board,
  scope,
  setScope,
}: {
  /** The board it filters: each one keeps its own choice. */
  board: string;
  scope: LeaderboardScope;
  setScope: (scope: LeaderboardScope) => void;
}) {
  const { kept, keep } = useKeptPlace<LeaderboardScope>(`board-${board}`);
  useEffect(() => {
    if (kept) setScope(kept);
  }, [kept, setScope]);
  useEffect(() => keep(scope), [keep, scope]);
  return (
    <div role="group" aria-label="Show players" className={SWITCH}>
      {SCOPES.map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={scope === value}
          onClick={() => setScope(value)}
          className={switchOption(scope === value)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
