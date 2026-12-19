'use client';

/**
 * components/themed-packs-panel.tsx
 * ---------------------------------------------------------------------------
 * The thematic shop: one themed booster per collection, premium-priced for
 * targeted pulls.
 *
 * Each theme deals 5 cards assigned to its category-graph collection,
 * ascending by rarity with variants rolled per pull - the same reveal the
 * random boosters use. Pricing, pool membership and the deal itself are server
 * decisions (`POST /api/packs/open-themed`); this panel only picks the theme
 * and animates what comes back.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSession } from 'next-auth/react';
import {
  ChevronDown,
  Clock,
  Crown,
  Layers,
  LifeBuoy,
  Loader2,
  LogIn,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

import { type ThemedPack } from '@/lib/packs/themed';
import { OFFICIAL_DROP_WEIGHTS, type PackOpening } from '@/lib/packs';
import {
  ApiError,
  errorMessage,
  fetchRotation,
  openThemedPackProgressive,
  toDisplayCard,
  withTurnstileStepUp,
  type RotatingThemeInfo,
} from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { RARITY_COLORS } from '@/lib/rarity-styles';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';
import type { PackCardFeed } from '@/lib/pack-card-feed';
import { beginPendingPackOpening } from '@/lib/pack-opening-resume';
import { completedOpening, startProgressiveOpening } from '@/lib/progressive-pack-opening';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { PackOpeningStatus } from './pack-opening-status';
import { WikicoinIcon } from './wikicoin-icon';
import { useDelayedFlag } from '@/lib/use-delayed-flag';

const SLOW_OPEN_MS = 1800;

export function ThemedPacksPanel({
  themes,
  featuredSlug = null,
  onOpeningChange,
  openRequest,
}: {
  /** Themes this panel sells. Empty hides the panel entirely. */
  themes: readonly ThemedPack[];
  /** Slug getting the rotating-spotlight badge, if any. */
  featuredSlug?: string | null;
  onOpeningChange?: (opening: boolean) => void;
  openRequest?: number;
}) {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();

  const [theme, setTheme] = useState<ThemedPack | null>(themes[0] ?? null);
  const [opening, setOpening] = useState<{ opening: PackOpening; feed: PackCardFeed } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBuying, setIsBuying] = useState(false);
  const handledOpenRequest = useRef(openRequest ?? 0);

  const [rotation, setRotation] = useState<{
    themes: RotatingThemeInfo[];
    pityPacks: number;
  } | null>(null);
  const sellsRotating = themes.some((pack) => pack.kind === 'rotating');
  useEffect(() => {
    if (!sellsRotating) return;
    let cancelled = false;
    fetchRotation()
      .then((info) => {
        if (!cancelled) setRotation(info);
      })
      .catch(() => {
        // The pack still opens without its details.
      });
    return () => {
      cancelled = true;
    };
  }, [sellsRotating]);
  const details =
    theme?.kind === 'rotating'
      ? (rotation?.themes.find((entry) => entry.slug === theme.slug) ?? null)
      : null;

  const discoveringCard = useDelayedFlag(isBuying, SLOW_OPEN_MS);
  const isSignedIn = Boolean(session?.user);
  const userId = session?.user?.id;
  const canAfford = theme !== null && coins !== null && coins >= theme.cost;

  const buy = useCallback(async () => {
    if (isBuying || !theme) return;
    setIsBuying(true);
    setError(null);
    // The reveal starts now, with placeholder cards; the server then reports the reveal
    // order, each card's artwork and each card in turn, and the screen shows them as they land.
    const { opening: provisional, controller } = startProgressiveOpening({
      id: `themed:${theme.slug}`,
      name: theme.name,
      description: theme.blurb,
      cardCount: theme.cardCount,
      cost: theme.cost,
      weights: OFFICIAL_DROP_WEIGHTS,
      accent: 'from-violet-500/20 to-violet-800/5 border-violet-500/40',
    });
    setOpening({ opening: provisional, feed: controller.feed });
    onOpeningChange?.(true);
    try {
      const result = await withTurnstileStepUp(
        (token) =>
          openThemedPackProgressive(
            theme.slug,
            token,
            {
              onLineup: (slots) =>
                controller.setLineup({
                  rarities: slots.map((slot) => slot.rarity),
                  variants: slots.map((slot) => slot.variant),
                }),
              onArtwork: (slot, imageUrl) => controller.hintArtwork(slot, imageUrl),
              onSlot: (slot) =>
                controller.setCard(slot.slot, toDisplayCard(slot.card), slot.rarity, slot.variant),
            },
            theme.kind === 'rotating' ? theme.cost : undefined,
          ),
        requestTurnstileToken,
      );
      // The purchase is committed: the cards are owned, and the opening can be resumed.
      controller.commit(result.slots.map((slot) => slot.card.userCardId));
      setCoins(result.coinsRemaining);
      beginPendingPackOpening(
        userId,
        completedOpening(
          provisional,
          result.slots.map((slot) => ({ ...slot, card: toDisplayCard(slot.card) })),
        ),
      );
    } catch (cause) {
      // Nothing was charged: close the reveal that had already started.
      setOpening(null);
      onOpeningChange?.(false);
      const message =
        cause instanceof ApiError && cause.status === 402
          ? `Not enough WikiCoins - a ${theme.name} pack costs ${formatWikicoins(theme.cost)}.`
          : cause instanceof ApiError && cause.status === 409
            ? errorMessage(cause, 'That collection is too small to pack yet.')
            : errorMessage(cause, 'Could not open the themed pack.');
      setError(message);
      notify(message);
    } finally {
      setIsBuying(false);
    }
  }, [isBuying, theme, requestTurnstileToken, setCoins, onOpeningChange, notify, userId]);

  useEffect(() => {
    if (openRequest === undefined || openRequest === handledOpenRequest.current) return;
    if (status === 'loading') return;
    handledOpenRequest.current = openRequest;
    void buy();
  }, [openRequest, status, buy]);

  if (themes.length === 0 || !theme) return null;

  if (status === 'loading') {
    return (
      <div className="flex min-h-[2.5rem] items-center justify-center gap-2" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="text-sm text-slate-500">Checking your session…</span>
      </div>
    );
  }

  if (opening) {
    return (
      <BoosterReveal
        opening={opening.opening}
        feed={opening.feed}
        onDone={() => {
          setOpening(null);
          onOpeningChange?.(false);
        }}
      />
    );
  }

  return (
    <div className="space-y-3">
      {/* The pack carousel already shows the pack's name, price and card count, so the
          picker only appears when this panel sells several themes. */}
      {themes.length > 1 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {themes.map((pack) => {
            const isActive = pack.slug === theme.slug;
            const spotlight = featuredSlug === pack.slug || pack.featured === true;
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
                    : 'bg-surface-raised/60 border-surface-border hover:border-slate-500',
                )}
              >
                <span
                  className={cn(
                    'text-sm font-semibold',
                    isActive ? 'text-ink' : 'text-ink-secondary',
                  )}
                >
                  {pack.name}
                </span>
                {spotlight ? (
                  <span className="mt-1 inline-block rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700 ring-1 ring-inset ring-amber-400/30 dark:text-amber-300">
                    Featured this week
                  </span>
                ) : null}
                <span className="mt-1 block text-xs text-slate-500">{pack.blurb}</span>
                <span className="mt-2 flex items-center gap-1 font-mono text-xs tabular-nums text-amber-700 dark:text-amber-300">
                  <WikicoinIcon className="h-3.5 w-3.5 text-[9px]" />
                  {formatWikicoins(pack.cost)} · {pack.cardCount} cards
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* No framed panel or blurb: the cover names the theme, the caption gives the price
          and the purchase dialog confirms it. The guarantee, the shop date and the real
          odds stay one tap away, because players pay coins for them. */}
      <div className="mx-auto flex w-full max-w-md flex-col items-center gap-1 text-center">
        {!isSignedIn ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <LogIn className="h-3.5 w-3.5" aria-hidden />
            Sign in to open packs
          </span>
        ) : (
          <>
            <PackOpeningStatus
              busy={isBuying}
              label={discoveringCard ? 'Discovering a new card on Wikipedia…' : 'Opening…'}
            />
            {coins !== null && !canAfford && !isBuying ? (
              <span className="text-xs text-amber-700 dark:text-amber-300">
                Not enough WikiCoins
              </span>
            ) : null}
          </>
        )}

        {theme.kind === 'rotating' && details ? (
          <RotatingThemeDetails
            details={details}
            themeName={theme.name}
            cardCount={theme.cardCount}
            guarantee={RARITY_LABELS[theme.guarantee ?? 'RARE']}
            endsAt={theme.endsAt ?? null}
            // Featured packs already guarantee a Super Rare, so the safety net never applies.
            pityPacks={theme.featured ? null : (rotation?.pityPacks ?? null)}
          />
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

function formatRate(percent: number): string {
  if (percent <= 0) return '0%';
  if (percent < 0.1) return `${percent.toFixed(2)}%`;
  if (percent < 10) return `${percent.toFixed(1)}%`;
  return `${Math.round(percent)}%`;
}

function formatLeaves(endsAt: string): string {
  const days = Math.max(0, Math.ceil((new Date(endsAt).getTime() - Date.now()) / 86_400_000));
  if (days <= 1) return 'Leaves the shop tomorrow.';
  return `Leaves the shop in ${days} days.`;
}

/**
 * What a weekly theme deals, folded by default so the stage stays the pack
 * itself, but one tap away because players pay coins for these odds: one
 * plain line per fact, then the real chance for each card as a small table.
 */
function RotatingThemeDetails({
  details,
  themeName,
  cardCount,
  guarantee,
  endsAt,
  pityPacks,
}: {
  details: RotatingThemeInfo;
  themeName: string;
  cardCount: number;
  guarantee: string;
  endsAt: string | null;
  pityPacks: number | null;
}) {
  const facts: Array<{ Icon: LucideIcon; text: ReactNode }> = [
    {
      Icon: Layers,
      text: `${cardCount} cards per pack, drawn from ${formatNumber(details.totalCards)} ${themeName} cards.`,
    },
    { Icon: ShieldCheck, text: `Every pack has at least one ${guarantee} or better.` },
  ];
  if (details.headline) {
    facts.push({
      Icon: Crown,
      text: (
        <>
          Rarest card:{' '}
          <span className="font-semibold text-ink">{details.headline.displayTitle}</span> (
          {RARITY_LABELS[details.headline.rarity]}).
        </>
      ),
    });
  }
  if (pityPacks !== null) {
    facts.push({
      Icon: LifeBuoy,
      text: `No Super Rare in ${pityPacks - 1} packs of this theme? Your next one has one for sure.`,
    });
  }
  if (endsAt) facts.push({ Icon: Clock, text: formatLeaves(endsAt) });

  return (
    <details className="group w-full text-left text-sm">
      <summary className="mx-auto flex w-fit cursor-pointer select-none items-center gap-1 text-ink-muted hover:text-ink-secondary">
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
        What&rsquo;s in this pack
      </summary>
      <div className="mt-3 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--well)] p-3">
        <ul className="space-y-1.5 text-ink-secondary">
          {facts.map(({ Icon, text }, index) => (
            <li key={index} className="flex items-start gap-2">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Chance for each card
          </p>
          <ul className="mt-1.5 grid grid-flow-col grid-rows-3 gap-x-6 gap-y-1">
            {RARITY_TIERS.map((tier) => (
              <li key={tier} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                  <span
                    aria-hidden
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: RARITY_COLORS[tier].base }}
                  />
                  {RARITY_LABELS[tier]}
                </span>
                <span className="font-mono tabular-nums text-ink">
                  {formatRate(details.rates[tier])}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}
