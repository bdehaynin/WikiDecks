'use client';

/**
 * components/pack-opening-experience.tsx
 * ---------------------------------------------------------------------------
 * Stream-friendly pack opening: scissors cut → foil tear → stacked card
 * browser.
 *
 * ## Flow
 *
 * `sealed`: the foil pack with a dotted seal line auto-cuts on a timer;
 * `tearing`: the top foil slice slides away. `browser`: all pulls face-up
 * in one stack - arrows and dots step through them (the final next
 * concludes the opening), and clicking the visible card opens its details
 * modal. No flip gestures, no tray, no summary grid: the stack IS the
 * reveal, so the sequence fits a phone viewport with no scrolling.
 *
 * There are no cosmetic pickers and no pre-reveal rarity hints: nothing on
 * screen gives away the pulls before the player steps to them.
 *
 * ## Data
 *
 * Presentational only: the opening arrives decided (cards, rarities,
 * variants), so the animation cannot desynchronise from what was minted.
 * `onComplete` fires once the viewer steps past the final card; the parent
 * owns whatever comes next (usually back to the booster stage).
 */

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { Check, ChevronLeft, ChevronRight, Globe2, Heart, Loader2, Sparkles } from 'lucide-react';

import { formatCount } from '@/lib/format';
import type { PackOpening } from '@/lib/packs';
import { PACK_STILL_SIZES, packArtFor, packStill, type PackArt } from '@/lib/packs/pack-art';
import type { DisplayCard } from '@/lib/card-types';
import type { RarityTier } from '@/lib/scoring';
import { rarityRank } from '@/lib/scoring';
import {
  playCardFlip,
  playLegendaryReveal,
  playPackOpen,
  packRipSoundsReady,
  preloadPackSounds,
  startBackgroundMusic,
  stopBackgroundMusic,
  whenPackRipSoundsReady,
} from '@/lib/audio';
import { PACK_FINISHED_EVENT } from '@/lib/pwa';
import { cn } from '@/lib/cn';
import { countNewCards } from '@/lib/discoveries';
import { useSoundEnabled } from '@/lib/settings';
import { prefetchPackArtwork } from '@/lib/prefetch-pack-artwork';
import type { PackCardFeed } from '@/lib/pack-card-feed';
import {
  readPendingPackOpening,
  updatePendingFavorite,
  updatePendingPackOpening,
  finishPendingPackOpening,
} from '@/lib/pack-opening-resume';

import { usePlayer } from './player-provider';
import { cardFacts, WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { PackQuickListModal } from './pack-quick-list-modal';
import { isShareworthyPull, PullShareButton } from './pull-share-button';
import { PackOpener3D, type PackOpener3DHandle } from './pack-opener-3d';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** True when a pull earns the dramatic treatment: Legendary is the ceiling. */
export function isLegendaryReveal(rarity: RarityTier | undefined): boolean {
  return rarity === 'LEGENDARY';
}

/** A short buzz in the hand for the two rarest pulls, on phones that can. */
function buzzForTopPull(rarity: RarityTier | undefined) {
  if (!rarity || rarityRank(rarity) < rarityRank('ULTRA_RARE')) return;
  if (prefersReducedMotion()) return;
  // iPhones and most computers do not have it.
  navigator.vibrate?.(isLegendaryReveal(rarity) ? [40, 60, 40, 60, 120] : 50);
}

/** True when the focused control left the page, so focus fell back to the document. */
function focusIsLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

/** The most pull dots that fit between the arrows on a phone, Share button included. */
const MAX_PHONE_DOTS = 7;

type Phase = 'sealed' | 'tearing' | 'browser';

const noSubscription = () => () => undefined;
const noVersion = () => 0;

export function PackOpeningExperience({
  opening,
  onComplete,
  userId,
  feed,
  doneLabel,
}: {
  opening: PackOpening;
  onComplete: () => void;
  /** Words for a button under the last card, where what follows matters more than a tick says. */
  doneLabel?: string;
  userId?: string | null;
  /**
   * Set when the pack is still being built: `opening.cards` are placeholders and
   * the reveal order, artwork and cards arrive through the feed. The sequence
   * starts at once; a card is shown as soon as it has arrived and is loaded.
   */
  feed?: PackCardFeed;
}) {
  // Re-render on every feed update without `opening` changing identity.
  useSyncExternalStore(
    feed ? feed.subscribe : noSubscription,
    feed ? feed.version : noVersion,
    noVersion,
  );
  const lineup = feed?.lineup() ?? null;
  const deliveredRarities = lineup?.rarities ?? opening.deliveredRarities;
  const variants = lineup?.variants ?? opening.variants;
  const [phase, setPhase] = useState<Phase>('sealed');
  const [preparedOpening, setPreparedOpening] = useState<PackOpening | null>(null);
  const artworkPreload = useRef<ReturnType<typeof prefetchPackArtwork> | null>(null);
  const navigationRequest = useRef(0);
  const [pendingPosition, setPendingPosition] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const preload = prefetchPackArtwork(opening.cards, feed);
    artworkPreload.current = preload;
    // Artwork announced ahead of its card starts loading straight away.
    const stopHints = feed?.onArtworkHint((index, imageUrl) => preload.hint(index, imageUrl));
    const pending = readPendingPackOpening(userId);
    const position = pending?.opening.seed === opening.seed ? pending.activeIndex : 0;
    preload.prioritize(position);
    void preload.cardReady[position]?.then(() => {
      if (!cancelled) setPreparedOpening(opening);
    });
    return () => {
      cancelled = true;
      artworkPreload.current = null;
      navigationRequest.current += 1;
      stopHints?.();
      preload.dispose();
    };
  }, [opening, userId, feed]);
  // Browser position: which pull sits on top, which way it arrived, and
  // whether its details modal is open. A new opening is a new seed.
  const [active, setActive] = useState(0);
  // With a feed the first card may not have arrived yet, whether or not it has artwork.
  const imagesPending = feed
    ? preparedOpening !== opening
    : Boolean(opening.cards[active]?.imageUrl) && preparedOpening !== opening;
  const [direction, setDirection] = useState<1 | -1>(1);
  const [details, setDetails] = useState<number | null>(null);
  const [listing, setListing] = useState<number | null>(null);
  const [listed, setListed] = useState<ReadonlySet<number>>(new Set());
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const { isPro } = usePlayer();
  // Cards already seen in this opening: a card's sound plays the first time only.
  const seen = useRef(new Set<number>());
  const [revisiting, setRevisiting] = useState(false);
  const completed = useRef(false);
  const resumedInBrowser = useRef(false);
  const cardSlotRef = useRef<HTMLDivElement>(null);
  const revealNavRef = useRef<HTMLElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  // Packs with their own art (the Standard Booster, the weekly themes, PRO)
  // get the interactive 3D opener; any other pack keeps the flat CSS pack.
  // Falls back automatically if WebGL is unavailable, or for players who
  // asked for less motion.
  const art = packArtFor(opening.pack);
  const is3DEligible = art !== null;
  const [webglFailed, setWebglFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => setReducedMotion(prefersReducedMotion()), []);
  const use3D = is3DEligible && !webglFailed && !reducedMotion;

  // Computed once per opening: drives both the tiered pack-rip sound and
  // the best-pull caption at the foot of the stage.
  const bestRarity = bestDeliveredRarity(deliveredRarities) ?? 'COMMON';

  // Warm the rarity-tiered WAVs (up to ~290KB apiece) as soon as the
  // opening mounts, so the first rip/flip never stalls on a cold fetch.
  useEffect(() => {
    preloadPackSounds();
  }, []);

  const total = opening.cards.length;
  function cardAt(position: number): DisplayCard | undefined {
    const card = feed ? (feed.card(position) ?? opening.cards[position]) : opening.cards[position];
    if (!card) return undefined;
    return card.userCardId && favorites[card.userCardId] !== undefined
      ? { ...card, isFavorite: favorites[card.userCardId]! }
      : card;
  }
  function favoriteChanged(card: DisplayCard, value: boolean) {
    const id = card.userCardId;
    if (!id) return;
    setFavorites((prev) => ({ ...prev, [id]: value }));
    updatePendingFavorite(userId, opening.seed, id, value);
  }
  const activeCard = cardAt(active);
  // A dot tells that its card is new once that card has been seen, not before.
  const ringed = (position: number) =>
    seen.current.has(position) && cardAt(position)?.newToCollection === true;
  const revealWidth = useRevealCardWidth(
    cardSlotRef,
    revealNavRef,
    phase === 'browser' && !imagesPending,
  );

  // The pack that was pressed is gone by now, and keyboard focus with it: pick
  // it up on the arrow, so Enter goes on through the cards.
  const revealing = phase === 'browser' && !imagesPending;
  useEffect(() => {
    if (revealing && focusIsLost()) nextRef.current?.focus({ preventScroll: true });
  }, [revealing]);

  // A new opening is a new seed: reset the whole sequence.
  useEffect(() => {
    const pending = readPendingPackOpening(userId);
    const resume = pending?.opening.seed === opening.seed && pending.revealStarted;
    resumedInBrowser.current = resume;
    setPhase(resume ? 'browser' : 'sealed');
    const start = resume ? pending.activeIndex : 0;
    setActive(start);
    seen.current = new Set(Array.from({ length: start + 1 }, (_, position) => position));
    setRevisiting(false);
    setPendingPosition(null);
    setDirection(1);
    setDetails(null);
    setListing(null);
    setFavorites({});
    // `webglFailed` is deliberately NOT reset here: it describes the device,
    // not the opening. This effect runs after the 3D child's layout effect,
    // so resetting it would undo a WebGL failure reported on mount and leave
    // the stage blank forever (the pack is already spent at that point).
    completed.current = false;
  }, [opening.seed, opening.cards, userId]);

  useEffect(() => {
    if (phase === 'browser' && !completed.current) {
      updatePendingPackOpening(userId, opening.seed, { activeIndex: active, revealStarted: true });
    }
  }, [phase, active, opening.seed, userId]);

  // Hands-free opening chain: laser cut, foil tear, stacked browser.
  // Timings zero out for reduced-motion players (instant cut). The tear
  // plays the pack-opening SFX; the ambient loop runs for the sequence.
  // The 3D pack (`use3D`) skips this entirely — it waits for the player's
  // tap or swipe instead of auto-cutting, and drives its own phase change below.
  useEffect(() => {
    if (use3D || resumedInBrowser.current) return;
    const pace = prefersReducedMotion() ? 0 : 1;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const startedAt = Date.now();
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      // The sealed pack shows for 750ms in total, counting any wait for the reveal order.
      const sealedLeft = Math.max(0, 750 * pace - (Date.now() - startedAt));
      // Sealed (laser sweep) -> tearing.
      timers.push(setTimeout(() => setPhase('tearing'), sealedLeft));
      // Tearing (slice slides away) -> stacked browser.
      timers.push(setTimeout(() => setPhase('browser'), sealedLeft + 650 * pace));
    };
    // A pack still being built tears once its reveal order is known: the tear sound and
    // sparkles depend on the best rarity inside. The tear also waits (briefly) for its
    // rip sound to be decoded, so the sound lands with the tear instead of after it.
    const waits: Promise<unknown>[] = [];
    if (feed && !feed.lineup()) waits.push(feed.lineupReady);
    if (!packRipSoundsReady()) waits.push(whenPackRipSoundsReady(PACK_SOUND_WAIT_MS));
    if (waits.length) void Promise.all(waits).then(schedule);
    else schedule();
    return () => {
      cancelled = true;
      for (const timer of timers) clearTimeout(timer);
    };
  }, [opening.seed, use3D, feed]);

  // Foil tear SFX lands exactly on the tearing phase (non-3D path only —
  // the 3D path plays it from `handle3DTearStart` instead, as the foil starts to tear).
  useEffect(() => {
    if (!use3D && phase === 'tearing') void playPackOpen(bestRarity);
    // bestRarity is derived from opening.deliveredRarities, already a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, opening.seed, use3D]);

  // The 3D pack reports its own tear/open moment instead of a timer chain,
  // and goes straight to the stacked browser once the strip has flung away.
  function handle3DTearStart() {
    void playPackOpen(bestRarity);
  }
  function handle3DOpened() {
    setPhase('browser');
  }
  function handle3DFail() {
    // WebGL unavailable or the context died mid-session: fall back to the
    // pack's picture, which then resumes the normal auto-cut timer chain.
    setWebglFailed(true);
  }

  const [soundEnabled] = useSoundEnabled();
  // Stop immediately on mute (including another tab), hidden pages or unmount.
  useEffect(() => {
    const sync = () => {
      if (soundEnabled && document.visibilityState !== 'hidden') startBackgroundMusic();
      else stopBackgroundMusic();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      stopBackgroundMusic();
    };
  }, [opening.seed, soundEnabled]);

  const activeRarity = activeCard === undefined ? undefined : deliveredRarities[active];
  // Legendary on top earns the dramatic treatment: golden aura, badge and
  // sting. Golden anticipation sparkles for any SR-or-better pull.
  const legendaryActive = activeCard !== undefined && isLegendaryReveal(activeRarity);
  const rarePull = deliveredRarities.some(
    (rarity) => rarityRank(rarity) >= rarityRank('SUPER_RARE'),
  );
  // Celebration scales with the pull: a light shimmer for Super Rare, the
  // full burst only for Ultra Rare and above, so the big moments stay big.
  const topPull = deliveredRarities.some(
    (rarity) => rarityRank(rarity) >= rarityRank('ULTRA_RARE'),
  );

  function stepSound(target: number) {
    const rarity = deliveredRarities[target];
    void (isLegendaryReveal(rarity) ? playLegendaryReveal() : playCardFlip(rarity ?? 'COMMON'));
    if (soundEnabled) buzzForTopPull(rarity);
  }

  function showCard(position: number) {
    if (position < 0 || position >= total) return;
    const request = ++navigationRequest.current;
    const preload = artworkPreload.current;
    const display = () => {
      if (request !== navigationRequest.current || completed.current) return;
      setPendingPosition(null);
      if (position === active) return;
      const seenBefore = seen.current.has(position);
      seen.current.add(position);
      if (!seenBefore) stepSound(position);
      setRevisiting(seenBefore);
      setDirection(position > active ? 1 : -1);
      updatePendingPackOpening(userId, opening.seed, {
        activeIndex: position,
        revealStarted: true,
      });
      setActive(position);
    };
    if (!preload || preload.isReady(position)) display();
    else {
      // Keep the current face visible until the next one can be painted.
      setPendingPosition(position);
      preload.prioritize(position);
      void preload.cardReady[position]?.then(display);
    }
  }

  function step(delta: 1 | -1) {
    showCard(active + delta);
  }

  // Stepping past the final card concludes the opening (once).
  function finish() {
    if (completed.current) return;
    completed.current = true;
    finishPendingPackOpening(userId, opening.seed);
    window.dispatchEvent(new Event(PACK_FINISHED_EVENT));
    onComplete();
    // Back on the booster, once the packs are on screen again.
    setTimeout(() => {
      if (!focusIsLost()) return;
      document
        .querySelector<HTMLElement>('[data-pack-index][tabindex="0"]')
        ?.focus({ preventScroll: true });
    }, 100);
  }

  function next() {
    if (active >= total - 1) finish();
    else step(1);
  }

  // The pack and its cards are sized for the page seen from its top: a player who scrolled to the
  // pack, on a phone held sideways above all, would see the cards cut off under the top bar.
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (window.scrollY > 0 && !root.current?.closest('[role="dialog"]')) window.scrollTo(0, 0);
  }, [opening.seed]);

  return (
    // `data-pack-reveal` lets the pack page fold its booster-picking blurb
    // away while a pack is open, leaving the height to the card.
    <div ref={root} className="overflow-hidden" data-pack-reveal="">
      {use3D ? (
        phase === 'sealed' ? (
          <Pack3DStage
            art={art!}
            cardCount={opening.pack.cardCount}
            autoOpen={opening.pack.cost === 0}
            onTearStart={handle3DTearStart}
            onOpened={handle3DOpened}
            onFail={handle3DFail}
          />
        ) : null
      ) : phase === 'sealed' || phase === 'tearing' ? (
        art ? (
          <PicturePack
            art={art}
            name={opening.pack.name}
            total={total}
            tearing={phase === 'tearing'}
            belowPx={opening.pack.cost === 0 ? 0 : PACK_3D_HINT_PX}
          />
        ) : (
          <AutoCutPack name={opening.pack.name} total={total} tearing={phase === 'tearing'} />
        )
      ) : null}

      {phase === 'browser' && imagesPending ? <PackCardsWait /> : null}

      {phase === 'browser' && !imagesPending ? (
        // The extra top padding is the room the "New" / "World first" ribbon
        // and the "Legendary pull" label take above the card. Their bottom
        // margin centres them between the page title and the card (the
        // title grows at md).
        <div
          className="space-y-2 px-2 pb-2 pt-10 sm:space-y-3 sm:px-4 sm:pb-3 sm:pt-9"
          onKeyDown={(event) => {
            // The Share menu above the card uses the arrows itself.
            if (event.defaultPrevented) return;
            // A key held down stops at the last card; a new press finishes.
            if (event.key === 'ArrowRight') {
              if (event.repeat) step(1);
              else next();
            } else if (event.key === 'ArrowLeft') step(-1);
          }}
        >
          <div className="relative mx-auto max-w-2xl p-1 sm:p-2">
            {legendaryActive ? <LegendaryAura seed={opening.seed} /> : null}
            {/* The active pull on its own, straight on the page background
                (no deck behind it). Clicking it opens details - never a
                flip. The key restarts the turn on every step. The slot is
                sized to the viewport (see `useRevealCardWidth`) and the face
                inside is zoomed from its 13rem design, so art, type and
                stats all grow together and stay crisp. */}
            <div
              ref={cardSlotRef}
              className={cn('relative mx-auto', revealWidth === null && 'w-[min(80vw,18rem)]')}
              style={revealWidth === null ? undefined : { width: revealWidth }}
            >
              <p aria-live="polite" className="sr-only">
                {activeCard
                  ? `Card ${active + 1} of ${total}: ${activeCard.displayTitle}. ${cardFacts(activeCard)}${activeCard.newToCollection ? (activeCard.worldFirst ? ', world first' : ', new') : ''}.`
                  : ''}
              </p>
              {rarePull ? (
                <SparkleBurst seed={`${opening.seed}-stack`} count={topPull ? 26 : 10} />
              ) : null}
              {/* Above the card, never on it: a Legendary pull shares one row
                  with its New / World first ribbon. */}
              {legendaryActive ? (
                <div className="absolute bottom-full left-1/2 z-30 mb-[17px] flex -translate-x-1/2 items-center gap-1.5 md:mb-[18px]">
                  <p
                    role="status"
                    aria-label="Legendary pull"
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-widest text-amber-800 shadow-md ring-1 ring-inset ring-amber-400/60 dark:bg-amber-950 dark:text-amber-300"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden />
                    Legendary pull
                  </p>
                  {activeCard ? <DiscoveryBadge card={activeCard} inline /> : null}
                </div>
              ) : null}
              {activeCard ? (
                <div
                  key={`${opening.seed}-${active}`}
                  className={cn(
                    'relative [perspective:900px]',
                    direction === 1
                      ? 'motion-safe:animate-stack-in-right'
                      : 'motion-safe:animate-stack-in-left',
                  )}
                  // Legendary earns a slow, cinematic card turn that lasts as
                  // long as the jingle (~3.3s) instead of the usual 520ms -
                  // every other rarity keeps the stock timing untouched, and so
                  // does going back to a Legendary, which is silent.
                  style={legendaryActive && !revisiting ? { animationDuration: '3.3s' } : undefined}
                >
                  {legendaryActive ? null : <DiscoveryBadge card={activeCard} />}
                  <div
                    style={
                      revealWidth === null
                        ? undefined
                        : { width: REVEAL_CARD_BASE_PX, zoom: revealWidth / REVEAL_CARD_BASE_PX }
                    }
                  >
                    <WikiCard
                      card={activeCard}
                      onSelect={() => setDetails(active)}
                      selectLabel={`View details for ${activeCard.displayTitle} (card ${active + 1} of ${total})`}
                      onFavoriteChange={(value) => favoriteChanged(activeCard, value)}
                      interactive={false}
                      size="lg"
                      skipArticleFetch
                      variant={variants[active]}
                      artworkSizes={revealWidth === null ? undefined : `${revealWidth}px`}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* Under-card navigation: arrows bracket one dot per pull. The
              final next concludes the opening back to the booster stage. */}
          <nav
            ref={revealNavRef}
            aria-label="Pack cards"
            aria-busy={pendingPosition !== null}
            // Three columns keep the arrows centred while a Share button
            // sits to their right on a rare pull.
            className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3"
          >
            <span aria-hidden />
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => step(-1)}
                disabled={active === 0 || pendingPosition !== null}
                aria-label="Previous card"
                className="rounded-full border border-[var(--border2)] bg-[var(--surface)] p-2.5 text-[var(--ink)] transition-colors [box-shadow:var(--shadow-btn)] hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-5 w-5" aria-hidden />
              </button>
              {/* A 15-card pack has too many dots for a phone: they pushed the
                  next arrow off the screen. A count takes their place there. */}
              {total > MAX_PHONE_DOTS ? (
                <span
                  data-testid="card-count"
                  aria-hidden
                  className="min-w-16 text-center text-sm font-semibold tabular-nums text-ink sm:hidden"
                >
                  {active + 1} / {total}
                </span>
              ) : null}
              <div
                className={cn(
                  'items-center gap-2',
                  total > MAX_PHONE_DOTS ? 'hidden sm:flex' : 'flex',
                )}
                role="group"
                aria-label="Card position"
              >
                {opening.cards.map((card, position) => (
                  <button
                    key={`${opening.seed}-dot-${card.id}-${position}`}
                    type="button"
                    onClick={() => showCard(position)}
                    aria-label={`Card ${position + 1} of ${total}`}
                    aria-current={position === active ? 'true' : undefined}
                    title={cardAt(position)?.displayTitle ?? card.displayTitle}
                    data-new={ringed(position) ? 'true' : undefined}
                    className={cn(
                      'h-2.5 rounded-full transition-all',
                      ringed(position) &&
                        'ring-2 ring-emerald-400/70 ring-offset-1 ring-offset-transparent',
                      position === active
                        ? 'w-6 bg-sky-600 shadow-[0_0_8px_rgba(2,132,199,0.45)] dark:bg-sky-400'
                        : 'w-2.5 bg-slate-400 hover:bg-sky-500 dark:bg-slate-500 dark:hover:bg-sky-400',
                    )}
                  />
                ))}
              </div>
              <button
                ref={nextRef}
                type="button"
                onClick={next}
                // One press, one card: a held Enter would skip the whole pack.
                onKeyDown={(event) => {
                  if (event.repeat && event.key === 'Enter') event.preventDefault();
                }}
                disabled={pendingPosition !== null}
                aria-label={active >= total - 1 ? 'Finish opening' : 'Next card'}
                className="rounded-full border border-[var(--border2)] bg-[var(--surface)] p-2.5 text-[var(--ink)] transition-colors [box-shadow:var(--shadow-btn)] hover:bg-[var(--surface-hover)]"
              >
                {active >= total - 1 ? (
                  <Check className="h-5 w-5" aria-hidden />
                ) : (
                  <ChevronRight className="h-5 w-5" aria-hidden />
                )}
              </button>
            </div>
            <div className="flex min-w-0 justify-start">
              {activeCard && isShareworthyPull(activeCard.rarity) ? (
                <PullShareButton card={activeCard} />
              ) : null}
            </div>
          </nav>
          {/* The sum comes with the last card: earlier it gives the pack away.
              Its line is kept free from the start, so nothing jumps. */}
          <div className={doneLabel ? 'flex min-h-11 justify-center' : 'min-h-4'}>
            {doneLabel ? (
              active >= total - 1 ? (
                <button type="button" onClick={finish} className="btn-primary w-full max-w-xs">
                  {doneLabel}
                </button>
              ) : null
            ) : activeCard?.wantedBy ? (
              <WantedLine wantedBy={activeCard.wantedBy} />
            ) : seen.current.size >= total ? (
              <NewCardsLine
                cards={opening.cards.map((card, position) => cardAt(position) ?? card)}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {details !== null && opening.cards[details] ? (
        <CardDetailsModal
          card={cardAt(details)!}
          owner={null}
          isPro={isPro}
          onClose={() => setDetails(null)}
          onChanged={() => undefined}
          onFavoriteChange={(value) => favoriteChanged(cardAt(details)!, value)}
          packOpening
          // In Settings the pack opens inside a blurred panel, which would hold the window in.
          portal
          listed={listed.has(details)}
          // A visitor's first pack is nobody's yet: there is no copy to sell.
          onListOnMarket={
            cardAt(details)?.userCardId
              ? () => {
                  setListing(details);
                  setDetails(null);
                }
              : undefined
          }
        />
      ) : null}

      {listing !== null && opening.cards[listing] ? (
        <PackQuickListModal
          card={cardAt(listing)!}
          onClose={() => setListing(null)}
          onListed={() => {
            setListed((current) => new Set(current).add(listing));
            setListing(null);
          }}
        />
      ) : null}
    </div>
  );
}

/** Design width of the card face: its type scale was set for 13rem. */
const REVEAL_CARD_BASE_PX = 208;
/** Never shrink the revealed card below this, even on a very short screen. */
const REVEAL_CARD_MIN_PX = 176;
/** On a phone held sideways, a small card in full beats a large one cut in half. */
const REVEAL_CARD_MIN_SIDEWAYS_PX = 118;
/**
 * Past this the card stops growing: the size of the competitor reveal the owner
 * compared against (~260px wide on a 1509px-wide desktop). 300px (PR #154)
 * still felt too big to the owner on 2026-12-19.
 */
const REVEAL_CARD_MAX_PX = 260;
/**
 * On phones the card stops at this share of the stage width, so it keeps a
 * margin on each side instead of filling the screen (owner, 2026-12-19).
 */
const REVEAL_CARD_MAX_STAGE_SHARE = 0.77;
/** Breathing room kept under the arrows, above any fixed bottom bar. */
const REVEAL_BOTTOM_GAP_PX = 20;

/**
 * Width for the revealed card: as large as the viewport allows with the
 * card and its arrows on screen together, without scrolling. Height
 * usually decides it (cards are 5:7), the stage width caps it on phones.
 * `null` until measured; re-measured whenever the viewport changes.
 */
function useRevealCardWidth(
  slotRef: RefObject<HTMLDivElement | null>,
  navRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    const measure = () => {
      const slot = slotRef.current;
      const nav = navRef.current;
      const stage = slot?.parentElement;
      if (!slot || !nav || !stage) return;
      const viewportHeight = window.innerHeight;
      // Page offset, not viewport offset: the reveal is sized for the page
      // seen from its top, so scrolling does not resize the card.
      const slotTop = slot.getBoundingClientRect().top + window.scrollY;
      const navHeight = nav.getBoundingClientRect().height;
      const navGap = nav.getBoundingClientRect().top - slot.getBoundingClientRect().bottom;
      const bottomBar = document.querySelector<HTMLElement>('[data-bottom-nav]');
      // Fixed bars cover the page (and have no offsetParent); a hidden one measures 0.
      const bottomBarHeight = bottomBar?.getBoundingClientRect().height ?? 0;
      const stageStyle = window.getComputedStyle(stage);
      const stageInner =
        stage.clientWidth -
        parseFloat(stageStyle.paddingLeft) -
        parseFloat(stageStyle.paddingRight);
      const availableHeight =
        viewportHeight -
        slotTop -
        Math.max(0, navGap) -
        navHeight -
        bottomBarHeight -
        REVEAL_BOTTOM_GAP_PX;
      const fit = Math.min(
        (availableHeight * 5) / 7,
        stageInner * REVEAL_CARD_MAX_STAGE_SHARE,
        REVEAL_CARD_MAX_PX,
      );
      const smallest = viewportHeight <= 500 ? REVEAL_CARD_MIN_SIDEWAYS_PX : REVEAL_CARD_MIN_PX;
      const next = Math.round(Math.max(Math.min(smallest, stageInner), fit));
      setWidth((previous) => (previous === next ? previous : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, [enabled, slotRef, navRef]);
  return width;
}

/**
 * "New" ribbon above a pull the player did not own yet; "World first" when
 * nobody had ever pulled that article. Sits fully above the card's top edge
 * so it covers neither the card nor the page title. `inline` drops the
 * positioning, for a row it shares with the Legendary pull label.
 */
export function DiscoveryBadge({ card, inline = false }: { card: DisplayCard; inline?: boolean }) {
  if (!card.newToCollection) return null;
  const world = card.worldFirst === true;
  return (
    <span
      data-testid="discovery-badge"
      className={cn(
        'pointer-events-none inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider shadow-lg ring-2',
        !inline &&
          'absolute bottom-full left-1/2 z-20 mb-[17px] -translate-x-1/2 motion-safe:animate-badge-pop md:mb-[20px]',
        world
          ? 'bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 text-amber-950 ring-white/80'
          : 'bg-emerald-500 text-white ring-white/80',
      )}
    >
      {world ? (
        <Globe2 className="h-3 w-3" aria-hidden />
      ) : (
        <Sparkles className="h-3 w-3" aria-hidden />
      )}
      {world ? 'World first' : 'New'}
    </span>
  );
}

/** The same line for a card that friends wish for: something to trade or to give. */
export function WantedLine({ wantedBy }: { wantedBy: NonNullable<DisplayCard['wantedBy']> }) {
  const { name, others } = wantedBy;
  return (
    <p className="flex items-center justify-center gap-1.5 text-center text-xs font-medium text-ink-muted">
      <Heart className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" aria-hidden />
      <span>
        <span translate="no" className="font-bold text-ink-body">
          {name}
        </span>
        {others > 0 ? ` and ${formatCount(others, 'other')} want this card` : ' wants this card'}
      </span>
    </p>
  );
}

/** One quiet line under the dots: how much of this pack was new. */
export function NewCardsLine({ cards }: { cards: readonly DisplayCard[] }) {
  const count = countNewCards(cards);
  if (count === 0) return null;
  const worldFirsts = cards.filter((card) => card.newToCollection && card.worldFirst).length;
  return (
    <p className="text-center text-xs font-medium text-ink-muted" data-testid="new-cards-line">
      <span className="font-bold text-emerald-600 dark:text-emerald-400">
        {count} new {count === 1 ? 'card' : 'cards'}
      </span>{' '}
      for your collection
      {worldFirsts > 0 ? (
        <>
          {' · '}
          <span className="font-bold text-amber-600 dark:text-amber-300">
            {worldFirsts} world {worldFirsts === 1 ? 'first' : 'firsts'}
          </span>
        </>
      ) : null}
    </p>
  );
}

/**
 * Golden sparkle burst for rare pulls: probabilistic anticipation candy.
 *
 * Shown while an opening containing SR-or-better is on stage, sparse for
 * Super Rare and full for Ultra Rare and above. The lights sit in the margins
 * on both sides of the card: spread over the whole stage, most hid behind it.
 * Particle
 * positions derive deterministically from the opening seed (mulberry-style
 * hash, no `Math.random`), so screenshots and tests reproduce exactly.
 * `prefers-reduced-motion` players get a static shimmer instead.
 */
function SparkleBurst({ seed, count = 26 }: { seed: string; count?: number }) {
  const particles = useMemo(() => {
    let state = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
      state ^= seed.charCodeAt(i);
      state = Math.imul(state, 0x01000193);
    }
    const next = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return Array.from({ length: count }, (_, i) => ({
      key: i,
      side: i % 2 === 0 ? 'right' : 'left',
      distance: next(),
      // One slot per pair down the card, so the lights never bunch up.
      top: ((Math.floor(i / 2) + next()) / Math.ceil(count / 2)) * 100,
      size: 3 + next() * 5,
      delay: next() * 1.2,
      duration: 1.4 + next() * 1.2,
    }));
  }, [seed, count]);

  return (
    <div
      aria-hidden
      data-testid="rare-sparkles"
      data-count={count}
      className="pointer-events-none absolute inset-0 [--sparkle-spread:2.25rem] sm:[--sparkle-spread:7rem]"
    >
      {particles.map((particle) => (
        <span
          key={particle.key}
          className="absolute animate-sparkle-twinkle rounded-full bg-amber-200 shadow-[0_0_8px_2px_rgba(251,191,36,0.8)] motion-reduce:animate-none"
          style={{
            [particle.side]: `calc(100% + 6px + ${particle.distance} * var(--sparkle-spread))`,
            top: `${particle.top}%`,
            width: particle.size,
            height: particle.size,
            animationDelay: `${particle.delay}s`,
            animationDuration: `${particle.duration}s`,
          }}
        />
      ))}
    </div>
  );
}
/**
 * Intense golden aura behind a Legendary top card: layered radial glow plus
 * a slow-pulsing ring. Decorative only - the "Legendary pull" status line
 * carries the announcement for assistive tech.
 */
function LegendaryAura({ seed }: { seed: string }) {
  return (
    <div aria-hidden data-testid="legendary-aura" className="pointer-events-none absolute inset-0">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_55%_at_50%_45%,rgba(245,158,11,0.28),transparent)] motion-reduce:opacity-70" />
      <div
        className="absolute left-1/2 top-[8%] h-72 w-72 -translate-x-1/2 rounded-full ring-2 ring-amber-300/50 motion-safe:animate-legendary-pulse"
        style={{ filter: `hue-rotate(${seed.length % 12}deg)` }}
      />
    </div>
  );
}

/** Highest-ranked tier in a pull, or `null` for an empty (never real) opening. */
function bestDeliveredRarity(rarities: readonly RarityTier[]): RarityTier | null {
  let best: RarityTier | null = null;
  for (const rarity of rarities) {
    if (!best || rarityRank(rarity) > rarityRank(best)) best = rarity;
  }
  return best;
}

/** How long the 3D pack may take to load before the flat pack takes over. */
const PACK_3D_READY_TIMEOUT_MS = 6000;
/**
 * Longest an automatic tear waits for its rip sound to finish decoding. The
 * flat pack's sealed beat (750ms) already covers most of it; past this the
 * pack opens anyway and a sound that still cannot start on time is dropped.
 */
const PACK_SOUND_WAIT_MS = 800;

/**
 * The interactive 3D pack: tap/click anywhere, or swipe across the top, to
 * tear it open (see `PackOpener3D` — no drag-to-rotate here, just the tear). Packs with
 * art of their own use this, or `PicturePack` without 3D; any other pack gets `AutoCutPack`.
 *
 * `autoOpen` (true for free packs) skips the tap gesture entirely: the
 * player already chose to open this pack from the selection carousel, so
 * it rips the moment the 3D engine finishes loading instead of waiting
 * for a second click. Packs that cost WikiCoins or real money keep the
 * tap or swipe — the purchase confirmation already asked once, so the tear
 * stays a deliberate, separate action.
 */
function Pack3DStage({
  art,
  cardCount,
  autoOpen,
  onTearStart,
  onOpened,
  onFail,
}: {
  art: PackArt;
  cardCount: number;
  autoOpen: boolean;
  onTearStart: () => void;
  onOpened: () => void;
  onFail: () => void;
}) {
  const openerRef = useRef<PackOpener3DHandle>(null);
  const packRef = useRef<HTMLDivElement>(null);
  const packHeight = usePack3DHeight(packRef, autoOpen ? 0 : PACK_3D_HINT_PX);
  // Watchdog: a GPU that never finishes loading the pack (or a throttled
  // animation loop) must not strand the player on an empty stage.
  const readyRef = useRef(false);
  const failRef = useRef(onFail);
  failRef.current = onFail;
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!readyRef.current) failRef.current();
    }, PACK_3D_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className="flex flex-col items-center gap-3 px-4 py-6" aria-live="polite">
      <div
        ref={packRef}
        className={cn(packHeight === null && 'h-[360px] w-56')}
        style={
          packHeight === null
            ? undefined
            : { height: packHeight, width: Math.round(packHeight * PACK_3D_ASPECT) }
        }
      >
        <PackOpener3D
          ref={openerRef}
          frontSrc={art.front}
          backSrc={art.back}
          gesture="tap"
          interactive={!autoOpen}
          holo={0.6}
          cardCount={cardCount}
          onReady={() => {
            readyRef.current = true;
            if (!autoOpen) return;
            // Free packs rip on their own: give the rip sound a moment to finish
            // decoding first so it plays with the tear, not a beat after it.
            if (packRipSoundsReady()) openerRef.current?.tearOpen();
            else {
              void whenPackRipSoundsReady(PACK_SOUND_WAIT_MS).then(() =>
                openerRef.current?.tearOpen(),
              );
            }
          }}
          onTearStart={onTearStart}
          onOpened={onOpened}
          onFail={onFail}
          aspect={PACK_3D_ASPECT}
          className="h-full w-full"
        />
      </div>
      {autoOpen ? null : (
        <p className="text-xs text-ink-muted">Tap the pack, or swipe across the top</p>
      )}
    </div>
  );
}

/** Width-to-height ratio of the 3D pack silhouette. */
const PACK_3D_ASPECT = 0.585;
/**
 * The sealed pack is as wide as the largest revealed card, so the card that
 * comes out of it never looks bigger than the pack. Taller than the card,
 * like a real booster.
 */
const PACK_3D_MAX_HEIGHT_PX = Math.round(REVEAL_CARD_MAX_PX / PACK_3D_ASPECT);
/** Floor for very short windows: as wide as the smallest revealed card. */
const PACK_3D_MIN_HEIGHT_PX = Math.round(REVEAL_CARD_MIN_PX / PACK_3D_ASPECT);
/** A phone held sideways: smaller, so the whole pack is on screen. */
const PACK_3D_MIN_HEIGHT_SIDEWAYS_PX = Math.round(REVEAL_CARD_MIN_SIDEWAYS_PX / PACK_3D_ASPECT);
/** Room for the "Tap the pack, or swipe across the top" line under a pack that waits for a tap. */
const PACK_3D_HINT_PX = 28;

/**
 * Height for the sealed 3D pack: the tallest that fits on screen above any
 * fixed bottom bar, without scrolling, up to `PACK_3D_MAX_HEIGHT_PX`.
 * Measured the same way as `useRevealCardWidth`, so the pack and the card
 * it reveals scale together. `null` until measured.
 */
function usePack3DHeight(
  packRef: RefObject<HTMLDivElement | null>,
  belowPx: number,
): number | null {
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const pack = packRef.current;
      const stage = pack?.parentElement;
      if (!pack || !stage) return;
      // Page offset, so scrolling does not resize the pack.
      const packTop = pack.getBoundingClientRect().top + window.scrollY;
      const bottomBar = document.querySelector<HTMLElement>('[data-bottom-nav]');
      const bottomBarHeight = bottomBar?.getBoundingClientRect().height ?? 0;
      const stageStyle = window.getComputedStyle(stage);
      const stageInner =
        stage.clientWidth -
        parseFloat(stageStyle.paddingLeft) -
        parseFloat(stageStyle.paddingRight);
      const availableHeight =
        window.innerHeight - packTop - belowPx - bottomBarHeight - REVEAL_BOTTOM_GAP_PX;
      const fit = Math.min(
        availableHeight,
        (stageInner * REVEAL_CARD_MAX_STAGE_SHARE) / PACK_3D_ASPECT,
        PACK_3D_MAX_HEIGHT_PX,
      );
      const smallest =
        window.innerHeight <= 500 ? PACK_3D_MIN_HEIGHT_SIDEWAYS_PX : PACK_3D_MIN_HEIGHT_PX;
      const floor = Math.min(smallest, stageInner / PACK_3D_ASPECT);
      const next = Math.round(Math.max(floor, fit));
      setHeight((previous) => (previous === next ? previous : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [packRef, belowPx]);
  return height;
}

/** Where a picture of a pack tears: just under the crimped top, above its name. */
const PICTURE_TEAR = '8%';

/**
 * A pack with its own art when 3D is slow, missing or not wanted (less motion): the picture of
 * the 3D pack, in the same place and size, whose top tears off. The pack the player chose stays
 * on screen from the tap to the cards.
 */
function PicturePack({
  art,
  name,
  total,
  tearing,
  belowPx,
}: {
  art: PackArt;
  name: string;
  total: number;
  tearing: boolean;
  /** Room the 3D pack keeps under it, so that both have the same size. */
  belowPx: number;
}) {
  const packRef = useRef<HTMLDivElement>(null);
  const packHeight = usePack3DHeight(packRef, belowPx);
  const picture = (clipPath: string, torn: string) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...(packStill(art.front) ?? { src: art.front })}
      sizes={PACK_STILL_SIZES}
      alt=""
      decoding="sync"
      draggable={false}
      style={{ clipPath }}
      className={cn(
        'absolute inset-0 h-full w-full object-contain transition-all duration-500 ease-in motion-reduce:transition-none',
        tearing && torn,
      )}
    />
  );
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-6" aria-live="polite">
      <div
        ref={packRef}
        role="img"
        aria-label={`Opening ${name}, ${total} cards inside`}
        className={cn('relative', packHeight === null && 'h-[360px] w-56')}
        style={
          packHeight === null
            ? undefined
            : { height: packHeight, width: Math.round(packHeight * PACK_3D_ASPECT) }
        }
      >
        {picture(`inset(${PICTURE_TEAR} 0 0 0)`, 'translate-y-10 opacity-0')}
        {picture(
          `inset(0 0 calc(100% - ${PICTURE_TEAR}) 0)`,
          '-translate-y-8 translate-x-1/2 rotate-12 opacity-0',
        )}
      </div>
    </div>
  );
}

function AutoCutPack({ name, total, tearing }: { name: string; total: number; tearing: boolean }) {
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-8" aria-live="polite">
      <div
        className={cn(
          'relative w-52 overflow-hidden rounded-2xl bg-gradient-to-b from-slate-200 via-slate-100 to-slate-300 shadow-card ring-1 ring-white/40 transition-all duration-500 motion-reduce:transition-none',
          tearing && '-translate-y-10 opacity-0',
        )}
        aria-label={`Opening ${name}, ${total} cards inside`}
        role="img"
      >
        {/* Top crimp */}
        <div className="h-3 bg-[repeating-linear-gradient(45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
        {/* Laser cut line: sweeps once across the seal, then the slice goes. */}
        <div className="relative h-8 overflow-hidden border-y border-cyan-200/60 bg-white/40">
          <span
            aria-hidden
            className="absolute inset-y-0 w-10 animate-cut-laser bg-gradient-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_18px_4px_rgba(103,232,249,0.9)] motion-reduce:animate-none motion-reduce:opacity-0"
          />
        </div>
        {/* Body */}
        <div className="relative px-4 py-8 text-center">
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/60 via-transparent to-violet-300/30" />
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 text-2xl font-bold text-white shadow-card">
            W
          </span>
          <p className="mt-2 text-sm font-black tracking-[0.2em] text-slate-700">{name}</p>
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-widest text-ink-muted">
            {total} cards inside
          </p>
        </div>
        <div className="h-3 bg-[repeating-linear-gradient(-45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
      </div>

      <p className="text-xs text-ink-muted">
        {tearing ? 'Foil tearing…' : 'Laser cutting the seal…'}
      </p>
    </div>
  );
}

/** How long an opened pack may show a bare spinner before it says what it is doing. */
const WAIT_NOTE_MS = 2500;

/**
 * Between the torn pack and its first card. A monthly pack writes its cards from
 * Wikipedia at that moment, which can take several seconds.
 */
function PackCardsWait() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), WAIT_NOTE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      className="flex h-44 flex-col items-center justify-center gap-3 px-4 py-8"
      aria-live="polite"
    >
      <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
      <span className={slow ? 'text-sm text-ink-muted' : 'sr-only'}>
        {slow ? 'Still preparing your cards…' : 'Loading cards…'}
      </span>
    </div>
  );
}
