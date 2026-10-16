'use client';

/**
 * components/themed-packs-panel.tsx
 * ---------------------------------------------------------------------------
 * The thematic shop: one themed booster per collection, premium-priced for
 * targeted pulls.
 *
 * Each theme deals 5 cards that all carry its Wikipedia category, ascending
 * by rarity with variants rolled per pull - the same reveal the random
 * boosters use. Pricing, pool membership and the deal itself are server
 * decisions (`POST /api/packs/open-themed`); this panel only picks the theme
 * and animates what comes back.
 */

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Loader2, LogIn, PackageOpen } from 'lucide-react';

import { type ThemedPack } from '@/lib/packs/themed';
import { OFFICIAL_DROP_WEIGHTS, type PackOpening } from '@/lib/packs';
import { ApiError, errorMessage, openThemedPack, toDisplayCard } from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import { beginPendingPackOpening, readPendingPackOpening } from '@/lib/pack-opening-resume';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { isTurnstileConfigured, TurnstileWidget } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { WikicoinIcon } from './wikicoin-icon';

export function ThemedPacksPanel({
  themes,
  featuredSlug = null,
}: {
  /** Themes this panel sells. Empty hides the panel entirely. */
  themes: readonly ThemedPack[];
  /** Slug getting the rotating-spotlight badge, if any. */
  featuredSlug?: string | null;
}) {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();
  const { notify } = useToast();

  const [theme, setTheme] = useState<ThemedPack | null>(themes[0] ?? null);
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBuying, setIsBuying] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileSignal, setTurnstileSignal] = useState(0);

  const isSignedIn = Boolean(session?.user);
  const userId = session?.user?.id;
  const canAfford = theme !== null && coins !== null && coins >= theme.cost;
  const botCheckPassed = !isTurnstileConfigured || turnstileToken !== null;

  useEffect(() => {
    if (!userId || !theme) return;
    const pending = readPendingPackOpening(userId);
    if (pending?.opening.pack.id === `themed:${theme.slug}`) {
      setOpening(pending.opening);
    }
  }, [theme, userId]);

  async function buy() {
    if (isBuying || !theme) return;
    setIsBuying(true);
    setError(null);
    try {
      const result = await openThemedPack(theme.slug, turnstileToken);
      setCoins(result.coinsRemaining);
      const nextOpening: PackOpening = {
        pack: {
          id: `themed:${theme.slug}`,
          name: theme.name,
          description: theme.blurb,
          cardCount: theme.cardCount,
          cost: theme.cost,
          weights: OFFICIAL_DROP_WEIGHTS,
          accent: 'from-violet-500/20 to-violet-800/5 border-violet-500/40',
        },
        seed: result.purchaseId,
        cards: result.slots.map((slot) => toDisplayCard(slot.card)),
        deliveredRarities: result.slots.map((slot) => slot.rarity),
        requestedRarities: result.slots.map((slot) => slot.rarity),
        variants: result.slots.map((slot) => slot.variant),
        downgraded: false,
        source: 'database',
        notice:
          result.refundedCoins > 0
            ? `${formatWikicoins(result.refundedCoins)} refunded for duplicates you already owned.`
            : null,
      };
      beginPendingPackOpening(userId, nextOpening);
      setOpening(nextOpening);
      notify(`${theme.name} opened - every card belongs to the collection.`, 'success');
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 402
          ? `Not enough wikicoins - a ${theme.name} pack costs ${formatWikicoins(theme.cost)}.`
          : cause instanceof ApiError && cause.status === 409
            ? errorMessage(cause, 'That collection is too small to pack yet.')
            : errorMessage(cause, 'Could not open the themed pack.');
      setError(message);
      notify(message);
    } finally {
      setIsBuying(false);
      setTurnstileSignal((signal) => signal + 1);
    }
  }

  if (themes.length === 0 || !theme) return null;

  if (status === 'loading') {
    return (
      <div className="panel flex h-40 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {themes.map((pack) => {
          const isActive = pack.slug === theme.slug;
          const spotlight = featuredSlug === pack.slug;
          return (
            <button
              key={pack.slug}
              type="button"
              onClick={() => setTheme(pack)}
              aria-pressed={isActive}
              className={cn(
                'rounded-xl border p-4 text-left transition-colors',
                isActive
                  ? 'border-violet-500/50 bg-gradient-to-br from-violet-500/20 to-violet-800/5 ring-1 ring-white/20'
                  : 'border-surface-border bg-surface-raised/60 hover:border-slate-500',
              )}
            >
              <span
                className={cn('text-sm font-semibold', isActive ? 'text-white' : 'text-slate-300')}
              >
                {pack.name}
              </span>
              {spotlight ? (
                <span className="mt-1 inline-block rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-400/30">
                  Featured this week
                </span>
              ) : null}
              <span className="mt-1 block text-xs text-slate-500">{pack.blurb}</span>
              <span className="mt-2 flex items-center gap-1 font-mono text-xs tabular-nums text-amber-300">
                <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                {formatWikicoins(pack.cost)} · {pack.cardCount} cards
              </span>
            </button>
          );
        })}
      </div>

      <div className="panel flex flex-wrap items-center gap-3 p-4">
        <p className="min-w-[12rem] flex-1 text-xs text-slate-500">
          Every card is guaranteed to belong to <span className="text-slate-300">{theme.name}</span>
          . Targeting costs extra - random boosters give more rarity per wikicoin.
        </p>
        {isTurnstileConfigured ? (
          <TurnstileWidget onVerify={setTurnstileToken} resetSignal={turnstileSignal} />
        ) : null}
        {!isSignedIn ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <LogIn className="h-3.5 w-3.5" aria-hidden />
            Sign in to open packs
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void buy()}
            disabled={isBuying || !canAfford || !botCheckPassed}
            title={!canAfford ? 'Not enough wikicoins' : undefined}
            className="btn-primary"
          >
            {isBuying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PackageOpen className="h-4 w-4" aria-hidden />
            )}
            {isBuying ? 'Opening…' : `Open ${theme.name} (${formatNumber(theme.cost)})`}
          </button>
        )}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {opening ? (
        <BoosterReveal opening={opening} userId={userId} onDone={() => setOpening(null)} />
      ) : null}
    </div>
  );
}
