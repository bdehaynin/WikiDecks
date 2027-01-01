'use client';

/**
 * components/coin-history.tsx
 * ---------------------------------------------------------------------------
 * The player's own WikiCoins history, opened from the store window or from
 * Settings: what came in, what went out, and the balance after each.
 */

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { History, Loader2 } from 'lucide-react';

import { errorMessage, getCoinHistory } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { chatDay, formatClock, formatNumber } from '@/lib/format';
import type { CoinHistoryPage } from '@/lib/server/coin-history';

import { LoadError } from './load-error';
import { ModalShell } from './modal-shell';

export function CoinHistoryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-ink-accent transition-colors hover:bg-surface-raised"
    >
      <History className="h-4 w-4" aria-hidden />
      Your history
    </button>
  );
}

export function CoinHistoryModal({ onClose }: { onClose: () => void }) {
  return (
    <ModalShell title="WikiCoins history" onClose={onClose}>
      <CoinHistory />
    </ModalShell>
  );
}

function CoinHistory() {
  const [page, setPage] = useState<CoinHistoryPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const live = useRef(true);

  const load = useCallback(async (before: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const next = await getCoinHistory(before);
      if (!live.current) return;
      setPage((shown) => ({
        lines: before && shown ? [...shown.lines, ...next.lines] : next.lines,
        before: next.before,
      }));
    } catch (cause) {
      if (live.current) setError(errorMessage(cause, 'Could not load your WikiCoins history.'));
    } finally {
      if (live.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    live.current = true;
    void load(null);
    return () => {
      live.current = false;
    };
  }, [load]);

  if (!page) {
    return error ? (
      <LoadError message={error} onRetry={() => load(null)} bare />
    ) : (
      <p role="status" className="flex justify-center py-10 text-ink-muted">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
        <span className="sr-only">Loading your history</span>
      </p>
    );
  }
  if (page.lines.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-ink-secondary">
        Nothing yet. Your first WikiCoins will show here.
      </p>
    );
  }
  return (
    <div>
      <ul>
        {page.lines.map((line, index) => {
          const day = chatDay(line.createdAt, page.lines[index - 1]?.createdAt);
          return (
            <Fragment key={line.id}>
              {day && (
                <li className="pb-1 pt-4 text-xs font-semibold text-ink-muted first:pt-0">{day}</li>
              )}
              <li className="flex items-start justify-between gap-4 border-b border-surface-border py-2.5">
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-ink">{line.label}</p>
                  <p className="text-xs text-ink-secondary [overflow-wrap:anywhere]">
                    {line.detail && <span>{line.detail} · </span>}
                    <span className="whitespace-nowrap">{formatClock(line.createdAt)}</span>
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p
                    className={cn(
                      'text-sm font-semibold',
                      line.delta > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-ink',
                    )}
                  >
                    {line.delta > 0 ? '+' : '-'}
                    {formatNumber(Math.abs(line.delta))}
                  </p>
                  <p className="text-xs text-ink-muted">Balance {formatNumber(line.balance)}</p>
                </div>
              </li>
            </Fragment>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="pt-3 text-center text-sm text-ink-secondary">
          {error}
        </p>
      )}
      {page.before && (
        <button
          type="button"
          onClick={() => void load(page.before)}
          disabled={loading}
          className="btn-ghost mt-4 w-full"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          Show older
        </button>
      )}
    </div>
  );
}
