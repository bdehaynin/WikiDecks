'use client';

/**
 * components/pack-opening-experience.tsx
 * ---------------------------------------------------------------------------
 * Stream-friendly pack opening: scissors cut → foil tear → peeking cards →
 * stacked card browser on a customizable mat.
 *
 * ## Flow
 *
 * `sealed`: the foil pack with a dotted seal line auto-cuts on a timer;
 * `tearing`: the top foil slice slides away while card tops peek out.
 * `peeking`: backs fan out of the sleeve. `browser`: all pulls face-up in
 * one stack - arrows and dots step through them (the final next concludes
 * the opening), and clicking the visible card opens its details modal.
 * No flip gestures, no tray, no summary grid: the stack IS the reveal, so
 * the sequence fits a phone viewport with no scrolling.
 *
 * ## Data
 *
 * Presentational only: the opening arrives decided (cards, rarities,
 * variants), so the animation cannot desynchronise from what was minted.
 * `onComplete` fires once the viewer steps past the final card; the parent
 * owns whatever comes next (usually back to the booster stage).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { STANDARD_BOOSTER_CARD_COUNT, STANDARD_BOOSTER_DEFINITION } from '@/lib/packs';
import type { DisplayCard } from '@/lib/card-types';
import type { RarityTier } from '@/lib/scoring';
import { RARITY_LABELS, rarityRank } from '@/lib/scoring';
import { PLAY_MATS, ROOM_BACKGROUNDS, useStageCosmetics } from '@/lib/cosmetics';
import {
  playCardFlip,
  playLegendaryReveal,
  playPackOpen,
  preloadPackSounds,
  startBackgroundMusic,
  stopBackgroundMusic,
} from '@/lib/audio';
import { cn } from '@/lib/cn';
import { useSoundEnabled } from '@/lib/settings';
import { prefetchPackArtwork } from '@/lib/prefetch-pack-artwork';
import {
  readPendingPackOpening,
  updatePendingPackOpening,
  finishPendingPackOpening,
} from '@/lib/pack-opening-resume';

import { usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';
import { CardDetailsModal } from './cards/card-details-modal';
import { PackQuickListModal } from './pack-quick-list-modal';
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

type Phase = 'sealed' | 'tearing' | 'peeking' | 'browser';

export function PackOpeningExperience({
  opening,
  onComplete,
  userId,
}: {
  opening: PackOpening;
  onComplete: () => void;
  userId?: string | null;
}) {
  const [phase, setPhase] = useState<Phase>('sealed');
  const [preparedOpening, setPreparedOpening] = useState<PackOpening | null>(null);
  const artworkPreload = useRef<ReturnType<typeof prefetchPackArtwork> | null>(null);
  const navigationRequest = useRef(0);
  const [pendingPosition, setPendingPosition] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const preload = prefetchPackArtwork(opening.cards);
    artworkPreload.current = preload;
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
      preload.dispose();
    };
  }, [opening, userId]);
  // Browser position: which pull sits on top, which way it arrived, and
  // whether its details modal is open. A new opening is a new seed.
  const [active, setActive] = useState(0);
  const imagesPending = Boolean(opening.cards[active]?.imageUrl) && preparedOpening !== opening;
  const [direction, setDirection] = useState<1 | -1>(1);
  const [details, setDetails] = useState<number | null>(null);
  const [listing, setListing] = useState<number | null>(null);
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const { isPro } = usePlayer();
  // Server slots when signed in, device-local picks for guests.
  const { mat, room, selectMat, selectRoom } = useStageCosmetics();
  const completed = useRef(false);
  const resumedInBrowser = useRef(false);

  // The Standard Booster gets the interactive 3D opener; every other pack
  // keeps the flat CSS pack for now. Falls back automatically if WebGL is
  // unavailable, or for players who asked for less motion.
  const is3DEligible = opening.pack.id === STANDARD_BOOSTER_DEFINITION.id;
  const [webglFailed, setWebglFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => setReducedMotion(prefersReducedMotion()), []);
  const use3D = is3DEligible && !webglFailed && !reducedMotion;

  // Computed once per opening: drives both the tiered pack-rip sound and
  // the best-pull caption at the foot of the stage.
  const bestRarity = bestDeliveredRarity(opening.deliveredRarities) ?? 'COMMON';

  // Warm the rarity-tiered WAVs (up to ~290KB apiece) as soon as the
  // opening mounts, so the first rip/flip never stalls on a cold fetch.
  useEffect(() => {
    preloadPackSounds();
  }, []);

  const total = opening.cards.length;
  function cardAt(position: number): DisplayCard | undefined {
    const card = opening.cards[position];
    if (!card) return undefined;
    return card.userCardId && favorites[card.userCardId] !== undefined
      ? { ...card, isFavorite: favorites[card.userCardId]! }
      : card;
  }
  function favoriteChanged(card: DisplayCard, value: boolean) {
    if (card.userCardId) setFavorites((prev) => ({ ...prev, [card.userCardId!]: value }));
  }
  const activeCard = cardAt(active);

  // A new opening is a new seed: reset the whole sequence.
  useEffect(() => {
    const pending = readPendingPackOpening(userId);
    const resume = pending?.opening.seed === opening.seed && pending.revealStarted;
    resumedInBrowser.current = resume;
    setPhase(resume ? 'browser' : 'sealed');
    setActive(resume ? pending.activeIndex : 0);
    setPendingPosition(null);
    setDirection(1);
    setDetails(null);
    setListing(null);
    setFavorites({});
    setWebglFailed(false);
    completed.current = false;
  }, [opening.seed, opening.cards, userId]);

  useEffect(() => {
    if (phase === 'browser' && !completed.current) {
      updatePendingPackOpening(userId, opening.seed, { activeIndex: active, revealStarted: true });
    }
  }, [phase, active, opening.seed, userId]);

  // Hands-free opening chain: laser cut, foil tear, peek, stacked browser.
  // Timings zero out for reduced-motion players (instant cut). The tear
  // plays the pack-opening SFX; the ambient loop runs for the sequence.
  // The 3D pack (`use3D`) skips this entirely — it waits for the player's
  // tap instead of auto-cutting, and drives its own phase change below.
  useEffect(() => {
    if (use3D || resumedInBrowser.current) return;
    const pace = prefersReducedMotion() ? 0 : 1;
    const timers: ReturnType<typeof setTimeout>[] = [
      // Sealed (laser sweep) -> tearing.
      setTimeout(() => setPhase('tearing'), 750 * pace),
      // Tearing (slice slides away) -> peeking.
      setTimeout(() => setPhase('peeking'), (750 + 650) * pace),
      // Peeking (cards slide out) -> stacked browser.
      setTimeout(() => setPhase('browser'), (750 + 650 + 900) * pace),
    ];
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [opening.seed, use3D]);

  // Foil tear SFX lands exactly on the tearing phase (non-3D path only —
  // the 3D path plays it from `handle3DTearStart` instead, right on tap).
  useEffect(() => {
    if (!use3D && phase === 'tearing') void playPackOpen(bestRarity);
    // bestRarity is derived from opening.deliveredRarities, already a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, opening.seed, use3D]);

  // The 3D pack reports its own tear/open moments instead of a timer chain.
  function handle3DTearStart() {
    void playPackOpen(bestRarity);
  }
  function handle3DOpened() {
    setPhase('peeking');
  }
  function handle3DFail() {
    // WebGL unavailable or the context died mid-session: fall back to the
    // flat CSS pack, which then resumes the normal auto-cut timer chain.
    setWebglFailed(true);
  }

  // Once the 3D tear hands off to 'peeking', carry on to 'browser' on the
  // same cadence the flat pack uses (the auto-timer chain above is skipped
  // for `use3D`, so this is its one remaining step).
  useEffect(() => {
    if (!use3D || phase !== 'peeking') return;
    const pace = prefersReducedMotion() ? 0 : 1;
    const timer = setTimeout(() => setPhase('browser'), 900 * pace);
    return () => clearTimeout(timer);
  }, [use3D, phase, opening.seed]);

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

  const activeRarity = activeCard === undefined ? undefined : opening.deliveredRarities[active];
  // Legendary on top earns the dramatic treatment: golden aura, badge and
  // sting. Golden anticipation for SR-or-better pulls, from peeking onward.
  const legendaryActive = activeCard !== undefined && isLegendaryReveal(activeRarity);
  const rarePull = opening.deliveredRarities.some(
    (rarity) => rarityRank(rarity) >= rarityRank('SUPER_RARE'),
  );

  function stepSound(target: number) {
    const rarity = opening.deliveredRarities[target];
    void (isLegendaryReveal(rarity) ? playLegendaryReveal() : playCardFlip(rarity ?? 'COMMON'));
  }

  function showCard(position: number) {
    if (position < 0 || position >= total) return;
    const request = ++navigationRequest.current;
    const preload = artworkPreload.current;
    const display = () => {
      if (request !== navigationRequest.current || completed.current) return;
      setPendingPosition(null);
      if (position === active) return;
      stepSound(position);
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
    onComplete();
  }

  function next() {
    if (active >= total - 1) finish();
    else step(1);
  }

  return (
    <div className={cn('overflow-hidden rounded-2xl ring-1 ring-surface-border', room.backdrop)}>
      {/* Cosmetic rails */}
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Play mat">
          {PLAY_MATS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => selectMat(option.id)}
              aria-pressed={mat.id === option.id}
              title={`${option.name} - ${option.blurb}`}
              className={cn(
                'h-6 w-6 rounded-full ring-2 ring-offset-2 ring-offset-transparent transition-transform hover:scale-110',
                mat.id === option.id ? 'ring-white' : 'ring-transparent',
                option.surface,
              )}
            >
              <span className="sr-only">{option.name}</span>
            </button>
          ))}
        </div>
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Room background"
        >
          {ROOM_BACKGROUNDS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => selectRoom(option.id)}
              aria-pressed={room.id === option.id}
              title={option.name}
              className={cn(
                'h-6 w-6 rounded-full ring-2 ring-offset-2 ring-offset-transparent transition-transform hover:scale-110',
                room.id === option.id ? 'ring-white' : 'ring-transparent',
                option.backdrop,
              )}
            >
              <span className="sr-only">{option.name}</span>
            </button>
          ))}
        </div>
        <span className="ml-auto text-[11px] text-slate-500">
          {mat.name} · {room.name}
        </span>
      </div>

      {use3D ? (
        phase === 'sealed' ? (
          <Pack3DStage
            autoOpen={opening.pack.cost === 0}
            onTearStart={handle3DTearStart}
            onOpened={handle3DOpened}
            onFail={handle3DFail}
          />
        ) : null
      ) : phase === 'sealed' || phase === 'tearing' ? (
        <AutoCutPack name={opening.pack.name} total={total} tearing={phase === 'tearing'} />
      ) : null}

      {phase === 'peeking' || (phase === 'browser' && imagesPending) ? (
        <div className="relative flex flex-col items-center gap-4 px-4 py-8" aria-live="polite">
          {rarePull ? <SparkleBurst seed={opening.seed} /> : null}
          <div className="relative flex h-44 items-end justify-center" aria-hidden>
            <div className="absolute bottom-0 h-28 w-64 rounded-t-2xl bg-gradient-to-b from-slate-300/40 to-slate-500/20 ring-1 ring-white/20" />
            {opening.cards.slice(0, 5).map((card, index) => (
              <div
                key={`${opening.seed}-peek-${card.id}-${index}`}
                className="mx-[-1.25rem]"
                style={{
                  transform: `rotate(${(index - 2) * 9}deg) translateY(${Math.abs(index - 2) * 4}px)`,
                }}
              >
                <div
                  className="h-36 w-24 animate-peek-up rounded-lg bg-gradient-to-br from-blue-600 to-violet-700 ring-2 ring-white/30 motion-reduce:animate-none"
                  style={{ animationDelay: `${index * 90}ms` }}
                />
              </div>
            ))}
          </div>
          <p className="text-sm text-slate-300">
            {total} cards sliding out of the {opening.pack.name}…
          </p>
        </div>
      ) : null}

      {phase === 'browser' && !imagesPending ? (
        <div className="space-y-3 px-4 py-5">
          <div
            className={cn(
              'relative mx-auto max-w-xl rounded-2xl border p-4',
              mat.surface,
              mat.rail,
            )}
          >
            {rarePull ? <SparkleBurst seed={`${opening.seed}-stack`} /> : null}
            {legendaryActive ? <LegendaryAura seed={opening.seed} /> : null}
            {legendaryActive ? (
              <p
                role="status"
                aria-label="Legendary pull"
                className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-3 py-1 text-xs font-bold uppercase tracking-widest text-amber-300 ring-1 ring-inset ring-amber-400/40"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                Legendary pull
              </p>
            ) : null}
            {/* Stacked deck: the active pull face-up on top, the next two
                peeking from behind. Clicking it opens details - never a
                flip. The key restarts the glide on every step. */}
            <div className="relative mx-auto w-48 sm:w-52" aria-live="polite">
              {active + 2 < total ? (
                <div
                  aria-hidden
                  className="absolute inset-0 translate-y-3 scale-[0.94] rounded-2xl bg-gradient-to-br from-blue-900/80 to-violet-900/80 ring-1 ring-white/10"
                />
              ) : null}
              {active + 1 < total ? (
                <div
                  aria-hidden
                  className="absolute inset-0 translate-y-1.5 scale-[0.97] rounded-2xl bg-gradient-to-br from-blue-800/90 to-violet-800/90 ring-1 ring-white/20"
                />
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
                  // every other rarity keeps the stock timing untouched.
                  style={legendaryActive ? { animationDuration: '3.3s' } : undefined}
                >
                  <WikiCard
                    card={activeCard}
                    onSelect={() => setDetails(active)}
                    selectLabel={`View details for ${activeCard.displayTitle} (card ${active + 1} of ${total})`}
                    onFavoriteChange={(value) => favoriteChanged(activeCard, value)}
                    interactive={false}
                    variant={opening.variants[active]}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {/* Under-card navigation: arrows bracket one dot per pull. The
              final next concludes the opening back to the booster stage. */}
          <nav
            aria-label="Pack cards"
            aria-busy={pendingPosition !== null}
            className="flex items-center justify-center gap-3"
          >
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={active === 0 || pendingPosition !== null}
              aria-label="Previous card"
              className="rounded-full border border-surface-border bg-surface-raised/60 p-2.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <div className="flex items-center gap-2" role="group" aria-label="Card position">
              {opening.cards.map((card, position) => (
                <button
                  key={`${opening.seed}-dot-${card.id}-${position}`}
                  type="button"
                  onClick={() => showCard(position)}
                  aria-label={`Card ${position + 1} of ${total}`}
                  aria-current={position === active ? 'true' : undefined}
                  title={card.displayTitle}
                  className={cn(
                    'h-2.5 rounded-full transition-all',
                    position === active
                      ? 'w-6 bg-white shadow-[0_0_8px_rgba(255,255,255,0.7)]'
                      : 'w-2.5 bg-white/25 hover:bg-white/50',
                  )}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={next}
              disabled={pendingPosition !== null}
              aria-label={active >= total - 1 ? 'Finish opening' : 'Next card'}
              className="rounded-full border border-surface-border bg-surface-raised/60 p-2.5 text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
            >
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
          </nav>
        </div>
      ) : null}

      {details !== null && opening.cards[details] ? (
        <CardDetailsModal
          card={cardAt(details)!}
          owner={null}
          isPro={isPro}
          onClose={() => setDetails(null)}
          onChanged={() => undefined}
          onFavoriteChange={(value) => favoriteChanged(opening.cards[details]!, value)}
          packOpening
          onListOnMarket={() => {
            setListing(details);
            setDetails(null);
          }}
        />
      ) : null}

      {listing !== null && opening.cards[listing] ? (
        <PackQuickListModal card={cardAt(listing)!} onClose={() => setListing(null)} />
      ) : null}

      <p className="px-4 pb-4 text-center text-[11px] text-slate-600">
        {opening.pack.name} · {total} cards · best pull {bestPullLabel(opening)}
      </p>
    </div>
  );
}

/**
 * Golden sparkle burst for rare pulls: probabilistic anticipation candy.
 *
 * Shown while an opening containing SR-or-better is on stage. Particle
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
      left: next() * 100,
      top: next() * 100,
      size: 3 + next() * 5,
      delay: next() * 1.2,
      duration: 1.4 + next() * 1.2,
    }));
  }, [seed, count]);

  return (
    <div
      aria-hidden
      data-testid="rare-sparkles"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {particles.map((particle) => (
        <span
          key={particle.key}
          className="absolute animate-sparkle-twinkle rounded-full bg-amber-200 shadow-[0_0_8px_2px_rgba(251,191,36,0.8)] motion-reduce:animate-none"
          style={{
            left: `${particle.left}%`,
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

function bestPullLabel(opening: PackOpening): string {
  const best = bestDeliveredRarity(opening.deliveredRarities);
  return best ? RARITY_LABELS[best] : '-';
}

/**
 * The interactive 3D Standard Booster: tap/click anywhere to tear it open
 * (see `PackOpener3D` — no drag-to-rotate here, just the tear). Only the
 * Standard Booster uses this; every other pack still gets `AutoCutPack`.
 *
 * `autoOpen` (true for free packs) skips the tap gesture entirely: the
 * player already chose to open this pack from the selection carousel, so
 * it rips the moment the 3D engine finishes loading instead of waiting
 * for a second click. Packs that cost WikiCoins or real money keep the
 * tap step — the purchase confirmation already asked once, so the tear
 * stays a deliberate, separate action.
 */
function Pack3DStage({
  autoOpen,
  onTearStart,
  onOpened,
  onFail,
}: {
  autoOpen: boolean;
  onTearStart: () => void;
  onOpened: () => void;
  onFail: () => void;
}) {
  const openerRef = useRef<PackOpener3DHandle>(null);

  return (
    <div className="flex flex-col items-center gap-3 px-4 py-6" aria-live="polite">
      <PackOpener3D
        ref={openerRef}
        frontSrc="/img/packs/standard-iridescent-front.png"
        backSrc="/img/packs/standard-iridescent-back.png"
        gesture="tap"
        interactive={!autoOpen}
        holo={0.6}
        cardCount={STANDARD_BOOSTER_CARD_COUNT}
        onReady={autoOpen ? () => openerRef.current?.tearOpen() : undefined}
        onTearStart={onTearStart}
        onOpened={onOpened}
        onFail={onFail}
        className="h-[360px] w-56"
      />
      {autoOpen ? null : <p className="text-xs text-slate-400">Tap the pack to open it</p>}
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
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            {total} cards inside
          </p>
        </div>
        <div className="h-3 bg-[repeating-linear-gradient(-45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
      </div>

      <p className="text-xs text-slate-400">
        {tearing ? 'Foil tearing…' : 'Laser cutting the seal…'}
      </p>
    </div>
  );
}
