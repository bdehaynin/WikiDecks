'use client';

/**
 * components/free-boosters-panel.tsx
 * ---------------------------------------------------------------------------
 * The free-booster stockpile: live count, refill countdown, and opening.
 *
 * One booster accrues per period up to 10 (10 min FREE, 3 min PRO — see
 * `lib/boosters.ts` and `TIER_LIMITS`); each
 * opening spends one and mints 5 cards on the official drop rates with a
 * guaranteed Rare-or-better floor. Openings carry a single-use Turnstile
 * token like paid purchases — free packs are the most farmable surface.
 */

import { useCallback, useEffect, useState } from 'react';
import { Gift, Loader2, PackageOpen } from 'lucide-react';

import { errorMessage, getBoosters, openFreeBooster, type BoosterState } from '@/lib/api-client';
import type { PackOpening } from '@/lib/packs';
import { formatNumber } from '@/lib/format';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { isTurnstileConfigured, TurnstileWidget } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';

function countdown(ms: number): string {
  if (ms <= 0) return 'Full stockpile';
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds}s`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function FreeBoostersPanel() {
  const { refresh: refreshPlayer } = usePlayer();
  const { notify } = useToast();

  const [stock, setStock] = useState<BoosterState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOpening, setIsOpening] = useState(false);
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileSignal, setTurnstileSignal] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setStock(await getBoosters());
    } catch {
      // Offline or signed out: the paid panels below still work.
      setStock(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Tick the refill countdown locally; re-read the stockpile every minute
  // in case accrual crossed a boundary (or another tab spent a pack).
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      void load();
    }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const botCheckPassed = !isTurnstileConfigured || turnstileToken !== null;
  const canOpen = (stock?.boosters ?? 0) > 0 && !isOpening && botCheckPassed;

  async function open() {
    if (!canOpen) return;
    setIsOpening(true);
    setError(null);
    try {
      const result = await openFreeBooster(turnstileToken);
      setOpening(result.opening);
      setStock({
        boosters: result.boosters,
        cap: stock?.cap ?? 10,
        nextRefillAt: result.nextRefillAt,
      });
      await refreshPlayer();
      notify(`Free booster opened: ${formatNumber(result.granted)} new cards.`, 'success');
    } catch (cause) {
      const message = errorMessage(cause, 'Could not open the booster.');
      setError(message);
      notify(message);
    } finally {
      setIsOpening(false);
      setTurnstileSignal((signal) => signal + 1);
    }
  }

  return (
    <section aria-labelledby="free-boosters" className="panel space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="free-boosters"
            className="inline-flex items-center gap-2 text-sm font-semibold text-white"
          >
            <Gift className="h-4 w-4 text-emerald-400" aria-hidden />
            Free boosters
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {isLoading || !stock ? (
              'Checking your stockpile…'
            ) : (
              <>
                <span className="font-mono tabular-nums text-white">
                  {stock.boosters}/{stock.cap}
                </span>{' '}
                stockpiled · one every {stock.refillMinutes ?? 10} min · next in{' '}
                {countdown(new Date(stock.nextRefillAt).getTime() - now)} · 5 cards, Rare-or-better
                guaranteed
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void open()}
          disabled={!canOpen}
          className="btn-primary"
          title={!botCheckPassed ? 'Complete the challenge first' : undefined}
        >
          {isOpening ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <PackageOpen className="h-4 w-4" aria-hidden />
          )}
          {isOpening ? 'Opening…' : 'Open free booster'}
        </button>
      </div>

      {isTurnstileConfigured ? (
        <TurnstileWidget onVerify={setTurnstileToken} resetSignal={turnstileSignal} />
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {opening ? <BoosterReveal opening={opening} /> : null}
    </section>
  );
}
