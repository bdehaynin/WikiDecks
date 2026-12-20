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
import Image from 'next/image';
import { useSession } from 'next-auth/react';
import {
  Check,
  ChevronDown,
  Clock,
  Crown,
  Layers,
  Loader2,
  LogIn,
  ShieldCheck,
  Trophy,
  type LucideIcon,
} from 'lucide-react';

import { type ThemedPack } from '@/lib/packs/themed';
import { OFFICIAL_DROP_WEIGHTS, type PackOpening } from '@/lib/packs';
import {
  ApiError,
  claimThemeAlbumStep,
  errorMessage,
  fetchRotation,
  openThemedPackProgressive,
  toDisplayCard,
  withTurnstileStepUp,
  type RotatingThemeCard,
  type RotatingThemeInfo,
  type RotationProgress,
} from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { THEME_ALBUM_MILESTONES, themeAlbumTitle } from '@/lib/packs/rotation';
import { themedPackArt } from '@/lib/packs/pack-art';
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
  progress = null,
  onOpened,
  onOpeningChange,
  openRequest,
}: {
  /** Themes this panel sells. Empty hides the panel entirely. */
  themes: readonly ThemedPack[];
  /** Slug getting the rotating-spotlight badge, if any. */
  featuredSlug?: string | null;
  /** The signed-in player's progress on each theme on sale, when known. */
  progress?: readonly RotationProgress[] | null;
  /** Called when an opening's reveal closes, so the progress can be refetched. */
  onOpened?: () => void;
  onOpeningChange?: (opening: boolean) => void;
  openRequest?: number;
}) {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();

  // Keep the slug, not the pack: the pack's price can change after mount (the
  // player's first-pack half price arrives with their progress).
  const [pickedSlug, setPickedSlug] = useState<string | null>(themes[0]?.slug ?? null);
  const theme: ThemedPack | null =
    themes.find((pack) => pack.slug === pickedSlug) ?? themes[0] ?? null;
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
  const myProgress = theme ? (progress?.find((entry) => entry.slug === theme.slug) ?? null) : null;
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
      art: themedPackArt(theme.slug, theme.featured === true) ?? undefined,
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
      // A price change (first-pack half price used up elsewhere) needs the fresh price.
      if (cause instanceof ApiError && cause.status === 409) onOpened?.();
    } finally {
      setIsBuying(false);
    }
  }, [isBuying, theme, requestTurnstileToken, setCoins, onOpeningChange, notify, userId, onOpened]);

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
          onOpened?.();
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
                onClick={() => setPickedSlug(pack.slug)}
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

        {/* The page stays light: one quiet line for the first-pack price (the caption
            already shows the price paid, and the featured guarantee is printed on the
            pack), and everything else folds under "Odds and details". */}
        {theme.fullCost ? (
          <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
            First pack half price
          </span>
        ) : null}

        {theme.kind === 'rotating' && details ? (
          <RotatingThemeDetails
            details={details}
            themeName={theme.name}
            cardCount={theme.cardCount}
            guarantee={RARITY_LABELS[theme.guarantee ?? 'RARE']}
            rewardReady={albumRewardReady(myProgress)}
            showcase={
              <ThemeShowcase
                details={details}
                progress={myProgress}
                // Featured packs already guarantee a Super Rare, so the safety net never applies.
                pityPacks={theme.featured ? null : (rotation?.pityPacks ?? null)}
                endsAt={theme.endsAt ?? null}
                onAlbumClaimed={onOpened}
              />
            }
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

const DAY_MS = 86_400_000;

/** "Leaves in 5 days, back in about 2 months." from the shop dates. */
export function formatShopWindow(
  endsAt: string,
  returnsAt: string | null,
  now: number = Date.now(),
): string {
  const days = Math.max(0, Math.ceil((new Date(endsAt).getTime() - now) / DAY_MS));
  const leaves = days <= 1 ? 'Leaves tomorrow' : `Leaves in ${days} days`;
  if (!returnsAt) return `${leaves}.`;
  const awayDays = (new Date(returnsAt).getTime() - now) / DAY_MS;
  if (awayDays < 45) {
    const weeks = Math.max(1, Math.round(awayDays / 7));
    return `${leaves}, back in about ${weeks} ${weeks === 1 ? 'week' : 'weeks'}.`;
  }
  const months = Math.round(awayDays / 30.44);
  return `${leaves}, back in about ${months} months.`;
}

/** Text for the Super Rare safety net, from the packs opened since the last one. */
export function pityText(dryPacks: number, pityPacks: number): string {
  const left = Math.max(1, pityPacks - dryPacks);
  if (left === 1) return 'Your next pack has a Super Rare for sure.';
  return `Super Rare guaranteed within ${left} packs.`;
}

/** True when an album step is reached and not claimed yet. */
export function albumRewardReady(progress: RotationProgress | null): boolean {
  if (!progress) return false;
  const claimed = new Set(progress.albumClaimed ?? []);
  return THEME_ALBUM_MILESTONES.some(
    (step) => progress.owned >= step.cards && !claimed.has(step.cards),
  );
}

/**
 * Inside "Odds and details" under a themed pack: its three best cards, how
 * much of the theme the player owns, the album, the Super Rare safety net and
 * when the theme leaves. Folded so the page under the pack stays light.
 */
function ThemeShowcase({
  details,
  progress,
  pityPacks,
  endsAt,
  onAlbumClaimed,
}: {
  details: RotatingThemeInfo;
  progress: RotationProgress | null;
  pityPacks: number | null;
  endsAt: string | null;
  onAlbumClaimed?: () => void;
}) {
  const ownedShare =
    progress && details.totalCards > 0 ? Math.min(1, progress.owned / details.totalCards) : 0;
  const pityShare =
    progress && pityPacks ? Math.min(1, progress.dryPacks / Math.max(1, pityPacks - 1)) : 0;
  return (
    <div className="w-full space-y-2.5 text-left">
      {details.topCards.length > 0 ? (
        <div>
          <p className="text-center text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Top pulls
          </p>
          <ul className="mt-1.5 grid grid-cols-3 gap-2">
            {details.topCards.map((card) => (
              <TopPull key={card.id} card={card} />
            ))}
          </ul>
        </div>
      ) : null}

      {progress ? (
        <ProgressLine
          label={`You own ${formatNumber(progress.owned)} of ${formatNumber(details.totalCards)}`}
          share={ownedShare}
          barClassName="bg-violet-500"
        />
      ) : null}

      {progress ? (
        <ThemeAlbum slug={details.slug} progress={progress} onClaimed={onAlbumClaimed} />
      ) : null}

      {progress && pityPacks ? (
        <ProgressLine
          label={pityText(progress.dryPacks, pityPacks)}
          share={pityShare}
          barClassName="bg-amber-400"
        />
      ) : null}

      {endsAt ? (
        <p className="flex items-center justify-center gap-1.5 text-xs text-ink-muted">
          <Clock className="h-3.5 w-3.5" aria-hidden />
          {formatShopWindow(endsAt, details.returnsAt)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Theme album: three steps (10, 25 and 50 distinct cards of the theme), each
 * paying coins once; the last one also unlocks the theme's profile title.
 * The goal that makes one more pack worth opening.
 */
export function ThemeAlbum({
  slug,
  progress,
  onClaimed,
}: {
  slug: string;
  progress: RotationProgress;
  onClaimed?: () => void;
}) {
  const { setCoins } = usePlayer();
  const { notify } = useToast();
  const [claiming, setClaiming] = useState<number | null>(null);
  const [justClaimed, setJustClaimed] = useState<number[]>([]);
  const title = themeAlbumTitle(slug);
  const claimed = new Set([...(progress.albumClaimed ?? []), ...justClaimed]);

  const claim = async (cards: number) => {
    if (claiming !== null) return;
    setClaiming(cards);
    try {
      const result = await claimThemeAlbumStep(slug, cards);
      setCoins(result.coins);
      setJustClaimed((list) => [...list, cards]);
      notify(
        result.title
          ? `+${formatWikicoins(result.reward)} and the title ${result.title} is yours.`
          : `+${formatWikicoins(result.reward)} for your album.`,
        'success',
      );
      onClaimed?.();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim the reward.'), 'error');
      if (cause instanceof ApiError && cause.status === 409) onClaimed?.();
    } finally {
      setClaiming(null);
    }
  };

  return (
    <div>
      <p className="flex items-center justify-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
        <Trophy className="h-3.5 w-3.5" aria-hidden />
        Theme album
      </p>
      <ul className="mt-1.5 grid grid-cols-3 gap-2">
        {THEME_ALBUM_MILESTONES.map((step) => {
          const done = claimed.has(step.cards);
          const ready = !done && progress.owned >= step.cards;
          return (
            <li
              key={step.cards}
              className={cn(
                'flex flex-col items-center gap-0.5 rounded-xl px-1.5 py-2 text-center ring-1 ring-inset',
                done
                  ? 'bg-emerald-500/10 ring-emerald-500/30'
                  : ready
                    ? 'bg-amber-400/15 ring-amber-400/50'
                    : 'bg-[var(--well)] ring-[var(--border)]',
              )}
            >
              <span className="text-xs font-bold text-ink">{step.cards} cards</span>
              <span className="inline-flex items-center gap-1 text-[11px] text-ink-secondary">
                <WikicoinIcon className="h-3 w-3" />
                {formatNumber(step.coins)}
              </span>
              {step.title && title ? (
                <span className="text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                  Title: {title}
                </span>
              ) : null}
              {done ? (
                <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Check className="h-3 w-3" aria-hidden />
                  Claimed
                </span>
              ) : ready ? (
                <button
                  type="button"
                  onClick={() => void claim(step.cards)}
                  disabled={claiming !== null}
                  className="mt-0.5 rounded-full bg-amber-400 px-2.5 py-0.5 text-[11px] font-bold text-amber-950 hover:bg-amber-300 disabled:opacity-60"
                >
                  {claiming === step.cards ? 'Claiming...' : 'Claim'}
                </button>
              ) : (
                <span className="mt-0.5 text-[11px] text-ink-muted">
                  {formatNumber(step.cards - progress.owned)} to go
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TopPull({ card }: { card: RotatingThemeCard }) {
  const [broken, setBroken] = useState(false);
  const color = RARITY_COLORS[card.rarity].base;
  return (
    <li className="flex min-w-0 flex-col items-center gap-1">
      <div
        className="relative aspect-[3/4] w-full overflow-hidden rounded-lg bg-[var(--well)] ring-2"
        style={{ ['--tw-ring-color' as string]: color }}
      >
        {card.imageUrl && !broken ? (
          <Image
            src={card.imageUrl}
            alt=""
            fill
            sizes="96px"
            unoptimized
            onError={() => setBroken(true)}
            className="object-cover"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-lg font-black text-ink-muted">
            {card.displayTitle.slice(0, 1)}
          </span>
        )}
        <span
          className="absolute inset-x-0 bottom-0 px-1 py-0.5 text-center text-[9px] font-bold uppercase tracking-wider text-white"
          style={{ backgroundColor: color }}
        >
          {RARITY_LABELS[card.rarity]}
        </span>
      </div>
      <span className="w-full truncate text-center text-[11px] font-medium text-ink-secondary">
        {card.displayTitle}
      </span>
    </li>
  );
}

function ProgressLine({
  label,
  share,
  barClassName,
}: {
  label: string;
  share: number;
  barClassName: string;
}) {
  return (
    <div>
      <p className="text-center text-xs text-ink-secondary">{label}</p>
      <div className="mx-auto mt-1 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[var(--well)]">
        <div
          className={cn('h-full rounded-full transition-[width] duration-500', barClassName)}
          style={{ width: `${Math.round(share * 100)}%` }}
        />
      </div>
    </div>
  );
}

/**
 * What a weekly theme deals, folded by default so the stage stays the pack
 * itself, but one tap away because players pay coins for these odds: the
 * showcase (top pulls, album, shop dates), one plain line per fact, then the
 * real chance for each card as a small table. A dot on the toggle says an
 * album reward is waiting inside.
 */
function RotatingThemeDetails({
  details,
  themeName,
  cardCount,
  guarantee,
  rewardReady,
  showcase,
}: {
  details: RotatingThemeInfo;
  themeName: string;
  cardCount: number;
  guarantee: string;
  rewardReady: boolean;
  showcase: ReactNode;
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

  return (
    <details className="group w-full text-left text-sm">
      <summary className="mx-auto flex w-fit cursor-pointer select-none items-center gap-1 text-ink-muted hover:text-ink-secondary">
        <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
        Odds and details
        {rewardReady ? (
          <span className="ml-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            Reward ready
          </span>
        ) : null}
      </summary>
      <div className="mt-3 space-y-3 rounded-xl border border-[var(--border)] bg-[var(--well)] p-3">
        {showcase}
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
