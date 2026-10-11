'use client';

/**
 * components/pack-opening-experience.tsx
 * ---------------------------------------------------------------------------
 * Stream-friendly pack opening: scissors cut → foil tear → peeking cards →
 * tactile flip stack on a customizable mat.
 *
 * ## Flow
 *
 * `sealed`: the foil pack with a dotted seal line. Dragging the scissors
 * (Pointer Events - one code path for mouse and touch) across the line tears
 * it; a Cut button and keyboard control do the same without dragging.
 * `tearing`: the top foil slice slides away while card tops peek out.
 * `stack`: face-down cards on the equipped mat. Clicking the top card flips
 * it in 3D; dragging it off the stack lands it face-up in the revealed tray
 * and exposes the next card. A rarity edge-glow on the top card (toggleable
 * streamer mode) builds anticipation. `Reveal all` skips ahead for
 * accessibility and reduced-motion players.
 *
 * ## Data
 *
 * Presentational only: the opening arrives decided (cards, rarities,
 * variants), so the animation cannot desynchronise from what was minted.
 * `onComplete` fires once every card lands in the tray; the parent owns
 * whatever comes next (usually the collected grid).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, Volume2, VolumeX, Wand2 } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import type { DisplayCard } from '@/lib/card-types';
import type { CardVariant } from '@/lib/cards/variants';
import { STANDARD_VARIANT } from '@/lib/cards/variants';
import type { RarityTier } from '@/lib/scoring';
import { RARITY_LABELS, rarityRank } from '@/lib/scoring';
import { PLAY_MATS, ROOM_BACKGROUNDS, useStageCosmetics } from '@/lib/cosmetics';
import {
  playCardFlip,
  playLegendaryReveal,
  playPackOpen,
  startBackgroundMusic,
  stopBackgroundMusic,
} from '@/lib/audio';
import { useSoundEnabled } from '@/lib/settings';
import { cn } from '@/lib/cn';

import { WikiCard } from './wiki-card';

/** True when a pull earns the dramatic treatment: Legendary is the ceiling. */
export function isLegendaryReveal(rarity: RarityTier | undefined): boolean {
  return rarity === 'LEGENDARY';
}

type Phase = 'sealed' | 'tearing' | 'peeking' | 'stack';

/** Edge-glow per tier for the streamer reveal effect. */
const RARITY_GLOW: Record<RarityTier, string> = {
  COMMON: 'shadow-[0_0_18px_-2px_rgba(148,163,184,0.8)]',
  PC: 'shadow-[0_0_18px_-2px_rgba(96,165,250,0.8)]',
  RARE: 'shadow-[0_0_22px_-2px_rgba(168,85,247,0.9)]',
  SUPER_RARE: 'shadow-[0_0_24px_-2px_rgba(236,72,153,0.9)]',
  ULTRA_RARE: 'shadow-[0_0_26px_-2px_rgba(251,191,36,0.95)]',
  LEGENDARY: 'shadow-[0_0_30px_-2px_rgba(251,146,60,1)]',
};

const DRAG_THRESHOLD_PX = 110;

export function PackOpeningExperience({
  opening,
  onComplete,
}: {
  opening: PackOpening;
  onComplete: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('sealed');
  const [flipped, setFlipped] = useState<boolean[]>(() => opening.cards.map(() => false));
  const [tray, setTray] = useState<number[]>([]);
  const [streamerGlow, setStreamerGlow] = useState(true);
  const [soundOn, setSound] = useSoundEnabled();
  // Server slots when signed in, device-local picks for guests.
  const { mat, room, selectMat, selectRoom } = useStageCosmetics();
  const completed = useRef(false);

  const total = opening.cards.length;

  // A new opening is a new seed: reset the whole sequence.
  useEffect(() => {
    setPhase('sealed');
    setFlipped(opening.cards.map(() => false));
    setTray([]);
    completed.current = false;
  }, [opening.seed, opening.cards]);

  // Hands-free opening chain: laser cut, foil tear, peek, auto-deal.
  // Timings zero out for reduced-motion players (instant cut). The tear
  // plays the pack-opening SFX; the ambient loop runs for the sequence.
  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pace = reduced ? 0 : 1;
    const timers: ReturnType<typeof setTimeout>[] = [
      // Sealed (laser sweep) -> tearing.
      setTimeout(() => setPhase('tearing'), 750 * pace),
      // Tearing (slice slides away) -> peeking.
      setTimeout(() => setPhase('peeking'), (750 + 650) * pace),
      // Peeking (cards slide out) -> dealt stack.
      setTimeout(() => setPhase('stack'), (750 + 650 + 900) * pace),
    ];
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [opening.seed]);

  // Foil tear SFX lands exactly on the tearing phase.
  useEffect(() => {
    if (phase === 'tearing') void playPackOpen();
  }, [phase, opening.seed]);

  // Ambient music for the sequence; stops when the stage unmounts.
  useEffect(() => {
    startBackgroundMusic();
    return () => stopBackgroundMusic();
  }, [opening.seed]);

  const remaining = opening.cards.map((_, index) => index).filter((index) => !tray.includes(index));
  const top = remaining[0];
  const topRarity = top === undefined ? undefined : opening.deliveredRarities[top];
  // Legendary on top earns the dramatic treatment: golden aura, slow flip,
  // sting and (pre-flip) a shiver of anticipation.
  const legendaryTop = top !== undefined && isLegendaryReveal(topRarity);
  const legendaryPending = legendaryTop && !(flipped[top as number] ?? false);
  // Golden anticipation for SR-or-better pulls, from peeking onward.
  const rarePull = opening.deliveredRarities.some(
    (rarity) => rarityRank(rarity) >= rarityRank('SUPER_RARE'),
  );

  // Every card trayed: hand off once.
  useEffect(() => {
    if (total > 0 && tray.length === total && !completed.current) {
      completed.current = true;
      onComplete();
    }
  }, [tray, total, onComplete]);

  function flipSound(legendary: boolean) {
    void (legendary ? playLegendaryReveal() : playCardFlip());
  }

  function flipTop() {
    if (top === undefined) return;
    flipSound(isLegendaryReveal(opening.deliveredRarities[top]));
    setFlipped((current) => current.map((value, index) => (index === top ? true : value)));
  }

  function trayTop() {
    if (top === undefined) return;
    flipSound(isLegendaryReveal(opening.deliveredRarities[top]));
    setFlipped((current) => current.map((value, index) => (index === top ? true : value)));
    setTray((current) => [...current, top]);
  }

  function revealAll() {
    void playCardFlip();
    setFlipped(opening.cards.map(() => true));
    setTray(opening.cards.map((_, index) => index));
  }

  function toggleSound() {
    const next = !soundOn;
    setSound(next);
    if (!next) stopBackgroundMusic();
    else startBackgroundMusic();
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

      {phase === 'sealed' || phase === 'tearing' ? (
        <AutoCutPack name={opening.pack.name} total={total} tearing={phase === 'tearing'} />
      ) : null}

      {phase === 'peeking' ? (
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

      {phase === 'stack' ? (
        <div className="space-y-4 px-4 py-6">
          <div
            className={cn(
              'relative mx-auto max-w-xl rounded-2xl border p-6',
              mat.surface,
              mat.rail,
              legendaryPending && 'motion-safe:animate-legendary-shake',
            )}
          >
            {rarePull ? <SparkleBurst seed={`${opening.seed}-stack`} /> : null}
            {legendaryTop ? <LegendaryAura seed={opening.seed} /> : null}
            {top !== undefined ? (
              <div className="flex flex-col items-center">
                {legendaryTop ? (
                  <p
                    role="status"
                    aria-label="Legendary pull"
                    className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-3 py-1 text-xs font-bold uppercase tracking-widest text-amber-300 ring-1 ring-inset ring-amber-400/40"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden />
                    Legendary pull
                  </p>
                ) : null}
                <div className={cn(legendaryTop && 'scale-105 sm:scale-110')}>
                  <DraggableFlipCard
                    card={opening.cards[top] as DisplayCard}
                    variant={opening.variants[top]}
                    flipped={flipped[top] ?? false}
                    glow={streamerGlow}
                    legendary={legendaryTop}
                    onFlip={flipTop}
                    onRemove={trayTop}
                  />
                </div>
              </div>
            ) : null}
            {remaining.length > 1 ? (
              <p className="mt-3 text-center text-xs text-slate-400" aria-live="polite">
                {remaining.length} face-down behind it
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-400">
              <input
                type="checkbox"
                checked={streamerGlow}
                onChange={(event) => setStreamerGlow(event.target.checked)}
                className="h-4 w-4 rounded border-surface-border bg-surface-sunken text-fuchsia-500"
              />
              <Sparkles className="h-3.5 w-3.5" aria-hidden />
              Streamer glow
            </label>
            <button
              type="button"
              onClick={toggleSound}
              aria-pressed={soundOn}
              aria-label={soundOn ? 'Mute opening sounds' : 'Unmute opening sounds'}
              title={soundOn ? 'Mute sounds' : 'Unmute sounds'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-surface-border bg-surface-sunken px-2.5 py-1.5 text-xs text-slate-400 transition-colors hover:text-slate-200"
            >
              {soundOn ? (
                <Volume2 className="h-4 w-4" aria-hidden />
              ) : (
                <VolumeX className="h-4 w-4" aria-hidden />
              )}
              Sound
            </button>
            <button type="button" onClick={revealAll} className="btn-ghost">
              <Wand2 className="h-4 w-4" aria-hidden />
              Reveal all
            </button>
          </div>

          {tray.length > 0 ? (
            <div>
              <p className="mb-2 text-center text-xs uppercase tracking-wider text-slate-500">
                Revealed ({tray.length}/{total})
              </p>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {tray.map((index) => {
                  const card = opening.cards[index] as DisplayCard;
                  return (
                    <li key={`${opening.seed}-tray-${card.id}-${index}`}>
                      <WikiCard
                        card={card}
                        interactive={false}
                        variant={opening.variants[index] ?? STANDARD_VARIANT}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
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

function bestPullLabel(opening: PackOpening): string {
  let best: RarityTier | null = null;
  for (const rarity of opening.deliveredRarities) {
    if (!best || rarityRank(rarity) > rarityRank(best)) best = rarity;
  }
  return best ? RARITY_LABELS[best] : '-';
}

/** Card back: WikiDecks monogram on a foil gradient. */
function CardBack() {
  return (
    <div
      aria-hidden
      className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-blue-400/60 bg-[linear-gradient(135deg,#1e3a8a_0%,#6d28d9_50%,#0ea5e9_100%)] shadow-card"
    >
      <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-white/15 text-2xl font-black text-white ring-1 ring-white/40">
        W
      </span>
      <span className="text-[10px] font-bold tracking-[0.25em] text-white/80">WIKIDECKS</span>
    </div>
  );
}

function DraggableFlipCard({
  card,
  variant,
  flipped,
  glow,
  legendary,
  onFlip,
  onRemove,
}: {
  card: DisplayCard;
  variant: CardVariant | undefined;
  flipped: boolean;
  glow: boolean;
  /** Legendary pulls flip deliberately slowly with a golden edge. */
  legendary?: boolean;
  onFlip: () => void;
  onRemove: () => void;
}) {
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    origin.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const start = origin.current;
    if (!start || start.id !== event.pointerId) return;
    setDrag({ x: event.clientX - start.x, y: event.clientY - start.y });
  }

  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const start = origin.current;
    origin.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    setDrag(null);
    if (Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) onRemove();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onFlip();
    }
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={
        flipped
          ? `${card.displayTitle}, face up. Drag off the stack or press Enter to tray it.`
          : `Face-down card. Press Enter to flip, drag to slide off the stack.`
      }
      onClick={onFlip}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        origin.current = null;
        setDrag(null);
      }}
      className={cn(
        'w-48 cursor-grab touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:cursor-grabbing sm:w-52',
        glow && !flipped && RARITY_GLOW[card.rarity],
      )}
      style={
        drag
          ? { transform: `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 18}deg)` }
          : undefined
      }
    >
      <div className="[perspective:900px]">
        <div
          data-testid={legendary ? 'legendary-flip' : undefined}
          className={cn(
            'relative aspect-[5/7] transition-transform [transform-style:preserve-3d] motion-reduce:transition-none',
            legendary ? 'duration-[1600ms]' : 'duration-500',
            flipped && '[transform:rotateY(180deg)]',
          )}
        >
          <div className="absolute inset-0 [backface-visibility:hidden]">
            <CardBack />
          </div>
          <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]">
            <WikiCard card={card} interactive={false} variant={variant ?? STANDARD_VARIANT} />
          </div>
        </div>
      </div>
      <p className="mt-2 text-center text-[11px] text-slate-400">
        {flipped ? 'Drag it off the stack' : 'Click to flip · drag to slide off'}
      </p>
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
