'use client';

/**
 * components/pack-purchase-panel.tsx
 * ---------------------------------------------------------------------------
 * Buys a booster pack and reveals what came out.
 *
 * This is the paid path. It replaced a direct call to the free preview
 * endpoint (`/api/packs/open`), which granted nothing and charged nothing.
 *
 * ## Ownership of state
 *
 * The server is authoritative: `coinsRemaining` from the purchase response is
 * written straight into `PlayerProvider`, so the navbar updates without a
 * second round-trip. The client never computes a balance itself - a locally
 * decremented figure would drift from the database and could tell a player they
 * can afford something they cannot.
 *
 * ## Errors are distinguished, not flattened
 *
 * `402` (insufficient coins) is shown differently from `401` (session gone) and
 * from `503` (catalogue empty), because the player's next action differs in each
 * case. Collapsing them into "something went wrong" would be useless.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, LogIn, PackageOpen, TriangleAlert } from 'lucide-react';
import { useSession } from 'next-auth/react';

import { type PackDefinition, type PackOpening } from '@/lib/packs';
import {
  ApiError,
  errorMessage,
  purchasePack,
  toDisplayCard,
  type PurchasedCard,
  type PurchaseResult,
  type PurchaseSlot,
  withTurnstileStepUp,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { WikicoinIcon } from './wikicoin-icon';

interface PackPurchasePanelProps {
  pack: PackDefinition;
  onOpeningChange?: (opening: boolean) => void;
  openRequest?: number;
  onRequestOpen?: () => void;
}

/** Which failure the player is looking at, so the UI can react differently. */
type Failure = { kind: 'coins' | 'auth' | 'catalogue' | 'unknown'; message: string };

export function PackPurchasePanel({
  pack,
  onOpeningChange,
  openRequest,
  onRequestOpen,
}: PackPurchasePanelProps) {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();

  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isBuying, setIsBuying] = useState(false);
  const handledOpenRequest = useRef(openRequest ?? 0);

  const isSignedIn = Boolean(session?.user);
  const canAfford = coins !== null && coins >= pack.cost;

  const buy = useCallback(async () => {
    setIsBuying(true);
    setFailure(null);

    try {
      // Only the pack id is sent; the seed is minted server-side.
      const result = await withTurnstileStepUp(
        (token) => purchasePack(pack.id, token),
        requestTurnstileToken,
      );

      // Trust the server's figure, not our own arithmetic.
      setCoins(result.coinsRemaining);
      setOpening(toOpening(pack, result));
      onOpeningChange?.(true);
    } catch (error) {
      // Branch on the HTTP status so the player's next action is clear:
      // 402 means they need coins, 401 means their session is gone, and 503
      // means there is nothing to buy yet.
      if (error instanceof ApiError) {
        if (error.status === 402) setFailure({ kind: 'coins', message: error.message });
        else if (error.status === 401) setFailure({ kind: 'auth', message: error.message });
        else if (error.status === 503) setFailure({ kind: 'catalogue', message: error.message });
        else setFailure({ kind: 'unknown', message: error.message });
        notify(errorMessage(error, 'Could not buy that pack.'));
        return;
      }
      const message = errorMessage(error, 'Could not buy that pack.');
      setFailure({ kind: 'unknown', message });
      notify(message);
    } finally {
      setIsBuying(false);
    }
  }, [pack, setCoins, notify, requestTurnstileToken, onOpeningChange]);

  useEffect(() => {
    if (openRequest === undefined || openRequest === handledOpenRequest.current) return;
    if (status === 'loading') return;
    handledOpenRequest.current = openRequest;
    void buy();
  }, [openRequest, status, buy]);

  // ---------------------------------------------------------------- signed out
  if (status === 'loading') {
    return (
      <div className="panel flex h-40 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-12 text-center">
        <PackageOpen className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to open packs</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">
            Create an account to open free packs and save your cards.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/pack" className="btn-primary">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
          <Link href="/register" className="btn-ghost">
            Create an account
          </Link>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------- result
  if (opening) {
    return (
      <BoosterReveal
        opening={opening}
        onDone={() => {
          setOpening(null);
          onOpeningChange?.(false);
        }}
      />
    );
  }

  // ------------------------------------------------------------------ buy form
  return (
    <div className="panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">{pack.name}</h2>
          <p className="mt-0.5 text-sm text-ink-muted">
            {pack.cardCount} cards · {pack.description}
          </p>
        </div>

        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wider text-slate-500">Your balance</p>
          <p className="flex items-center justify-end gap-1 font-mono text-lg tabular-nums text-ink">
            <WikicoinIcon />
            {coins === null ? '-' : formatNumber(coins)}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => (onRequestOpen ? onRequestOpen() : void buy())}
        disabled={isBuying || coins === null || !canAfford}
        className="btn-primary mt-3 w-full sm:w-auto"
      >
        {isBuying ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <WikicoinIcon />}
        {isBuying ? 'Opening pack…' : `Buy for ${formatWikicoins(pack.cost)}`}
      </button>

      {/*
        A disabled button with no explanation is a dead end, so the reason is
        always spelled out.
      */}
      {coins !== null && !canAfford && !isBuying ? (
        <p className="mt-3 flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          You need {formatNumber(pack.cost - coins)} more coins for this pack. Try the{' '}
          <Link href={`/pack?packId=starter-folio`} className="underline underline-offset-2">
            Starter Folio
          </Link>
          , which costs less.
        </p>
      ) : null}

      {failure ? (
        <p
          role="alert"
          className={cn(
            'mt-4 rounded-lg border px-4 py-2.5 text-xs',
            failure.kind === 'coins'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-200'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-200',
          )}
        >
          {failure.message}
          {failure.kind === 'auth' ? (
            <Link href="/login?callbackUrl=/pack" className="ml-1 underline underline-offset-2">
              Sign in
            </Link>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Reshape a purchase response into the `PackOpening` the reveal component
 * already understands.
 *
 * Only granted slots become cards - a duplicate slot has no new card to show.
 * The rolled rarities are filtered to match so `best pull` stays accurate.
 */
function toOpening(pack: PackDefinition, result: PurchaseResult): PackOpening {
  // Type predicate so `slot.card` is non-null inside the map below; a plain
  // `.filter(Boolean)` would not narrow it.
  const grantedSlots = result.slots.filter(
    (slot): slot is PurchaseSlot & { card: PurchasedCard } => slot.card !== null,
  );

  return {
    pack,
    seed: result.seed,
    cards: grantedSlots.map((slot) => toDisplayCard(slot.card)),
    deliveredRarities: grantedSlots.map((slot) => slot.rolledRarity),
    requestedRarities: grantedSlots.map((slot) => slot.rolledRarity),
    variants: grantedSlots.map((slot) => slot.variant),
    downgraded: result.downgraded,
    source: 'database',
    notice: null,
  };
}
