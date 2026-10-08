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
 * (Pointer Events — one code path for mouse and touch) across the line tears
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

import { useEffect, useRef, useState } from 'react';
import { MousePointer2, Scissors, Sparkles, Wand2 } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import type { DisplayCard } from '@/lib/card-types';
import type { CardVariant } from '@/lib/cards/variants';
import { STANDARD_VARIANT } from '@/lib/cards/variants';
import type { RarityTier } from '@/lib/scoring';
import { RARITY_LABELS, rarityRank } from '@/lib/scoring';
import {
  cutComplete,
  cutProgress,
  PLAY_MATS,
  ROOM_BACKGROUNDS,
  useSelectedBackground,
  useSelectedMat,
} from '@/lib/cosmetics';
import { cn } from '@/lib/cn';

import { WikiCard } from './wiki-card';

type Phase = 'sealed' | 'tearing' | 'peeking' | 'stack';

/** Edge-glow per tier for the streamer reveal effect. */
const RARITY_GLOW: Record<RarityTier, string> = {
  COMMON: 'shadow-[0_0_18px_-2px_rgba(148,163,184,0.8)]',
  PC: 'shadow-[0_0_18px_-2px_rgba(96,165,250,0.8)]',
  RARE: 'shadow-[0_0_22px_-2px_rgba(168,85,247,0.9)]',
  SUPER_RARE: 'shadow-[0_0_24px_-2px_rgba(236,72,153,0.9)]',
  ULTRA_RARE: 'shadow-[0_0_26px_-2px_rgba(251,191,36,0.95)]',
  LEGENDARY: 'shadow-[0_0_30px_-2px_rgba(251,146,60,1)]',
  LEGENDARY_PLUS: 'shadow-[0_0_30px_-2px_rgba(212,175,55,1)]',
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
  const [cut, setCut] = useState(0);
  const [cutting, setCutting] = useState(false);
  const [flipped, setFlipped] = useState<boolean[]>(() => opening.cards.map(() => false));
  const [tray, setTray] = useState<number[]>([]);
  const [streamerGlow, setStreamerGlow] = useState(true);
  const [mat, selectMat] = useSelectedMat();
  const [room, selectBackground] = useSelectedBackground();
  const completed = useRef(false);

  const total = opening.cards.length;

  // A new opening is a new seed: reset the whole sequence.
  useEffect(() => {
    setPhase('sealed');
    setCut(0);
    setCutting(false);
    setFlipped(opening.cards.map(() => false));
    setTray([]);
    completed.current = false;
  }, [opening.seed, opening.cards]);

  // The tear plays, then card tops peek out of the sleeve.
  useEffect(() => {
    if (phase !== 'tearing') return;
    const timer = setTimeout(() => setPhase('peeking'), 650);
    return () => clearTimeout(timer);
  }, [phase]);

  const remaining = opening.cards.map((_, index) => index).filter((index) => !tray.includes(index));
  const top = remaining[0];

  // Every card trayed: hand off once.
  useEffect(() => {
    if (total > 0 && tray.length === total && !completed.current) {
      completed.current = true;
      onComplete();
    }
  }, [tray, total, onComplete]);

  function flipTop() {
    if (top === undefined) return;
    setFlipped((current) => current.map((value, index) => (index === top ? true : value)));
  }

  function trayTop() {
    if (top === undefined) return;
    setFlipped((current) => current.map((value, index) => (index === top ? true : value)));
    setTray((current) => [...current, top]);
  }

  function revealAll() {
    setFlipped(opening.cards.map(() => true));
    setTray(opening.cards.map((_, index) => index));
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
              title={`${option.name} — ${option.blurb}`}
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
              onClick={() => selectBackground(option.id)}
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
        <SealedPack
          name={opening.pack.name}
          total={total}
          cut={cut}
          tearing={phase === 'tearing'}
          cutting={cutting}
          onCutStart={() => setCutting(true)}
          onCutMove={setCut}
          onCutEnd={(progress) => {
            setCutting(false);
            if (cutComplete(progress)) setPhase('tearing');
            else setCut(0);
          }}
          onCutButton={() => setPhase('tearing')}
        />
      ) : null}

      {phase === 'peeking' ? (
        <div className="flex flex-col items-center gap-4 px-4 py-8">
          <div className="relative flex h-44 items-end justify-center" aria-hidden>
            <div className="absolute bottom-0 h-28 w-64 rounded-t-2xl bg-gradient-to-b from-slate-300/40 to-slate-500/20 ring-1 ring-white/20" />
            {opening.cards.slice(0, 5).map((card, index) => (
              <div
                key={`${opening.seed}-peek-${card.id}-${index}`}
                className="mx-[-1.25rem] h-36 w-24 rounded-lg bg-gradient-to-br from-blue-600 to-violet-700 ring-2 ring-white/30"
                style={{
                  transform: `rotate(${(index - 2) * 9}deg) translateY(${Math.abs(index - 2) * 4}px)`,
                }}
              />
            ))}
          </div>
          <p className="text-sm text-slate-300">
            {total} cards peeking out of the {opening.pack.name}
          </p>
          <button type="button" onClick={() => setPhase('stack')} className="btn-primary">
            <MousePointer2 className="h-4 w-4" aria-hidden />
            Draw the stack
          </button>
        </div>
      ) : null}

      {phase === 'stack' ? (
        <div className="space-y-4 px-4 py-6">
          <div className={cn('mx-auto max-w-xl rounded-2xl border p-6', mat.surface, mat.rail)}>
            {top !== undefined ? (
              <div className="flex justify-center">
                <DraggableFlipCard
                  card={opening.cards[top] as DisplayCard}
                  variant={opening.variants[top]}
                  flipped={flipped[top] ?? false}
                  glow={streamerGlow}
                  onFlip={flipTop}
                  onRemove={trayTop}
                />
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

function bestPullLabel(opening: PackOpening): string {
  let best: RarityTier | null = null;
  for (const rarity of opening.deliveredRarities) {
    if (!best || rarityRank(rarity) > rarityRank(best)) best = rarity;
  }
  return best ? RARITY_LABELS[best] : '—';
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
  onFlip,
  onRemove,
}: {
  card: DisplayCard;
  variant: CardVariant | undefined;
  flipped: boolean;
  glow: boolean;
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
          className={cn(
            'relative aspect-[5/7] transition-transform duration-500 [transform-style:preserve-3d] motion-reduce:transition-none',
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

function SealedPack({
  name,
  total,
  cut,
  tearing,
  cutting,
  onCutStart,
  onCutMove,
  onCutEnd,
  onCutButton,
}: {
  name: string;
  total: number;
  cut: number;
  tearing: boolean;
  cutting: boolean;
  onCutStart: () => void;
  onCutMove: (progress: number) => void;
  onCutEnd: (progress: number) => void;
  onCutButton: () => void;
}) {
  const sealRef = useRef<HTMLDivElement>(null);
  const activePointer = useRef<number | null>(null);

  function progressFromClientX(clientX: number): number {
    const seal = sealRef.current?.getBoundingClientRect();
    if (!seal) return 0;
    return cutProgress(clientX, seal.left, seal.width);
  }

  return (
    <div className="flex flex-col items-center gap-4 px-4 py-8">
      <div
        className={cn(
          'relative w-52 overflow-hidden rounded-2xl bg-gradient-to-b from-slate-200 via-slate-100 to-slate-300 shadow-card ring-1 ring-white/40 transition-transform duration-500 motion-reduce:transition-none',
          tearing && '-translate-y-10 opacity-0',
        )}
        aria-label={`Sealed ${name}, ${total} cards inside`}
        role="img"
      >
        {/* Top crimp */}
        <div className="h-3 bg-[repeating-linear-gradient(45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
        {/* Dotted seal line */}
        <div
          ref={sealRef}
          onPointerDown={(event) => {
            activePointer.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            onCutStart();
            onCutMove(progressFromClientX(event.clientX));
          }}
          onPointerMove={(event) => {
            if (activePointer.current !== event.pointerId) return;
            onCutMove(progressFromClientX(event.clientX));
          }}
          onPointerUp={(event) => {
            if (activePointer.current !== event.pointerId) return;
            activePointer.current = null;
            onCutEnd(progressFromClientX(event.clientX));
          }}
          onPointerCancel={() => {
            activePointer.current = null;
            onCutEnd(0);
          }}
          className="relative flex h-10 cursor-ew-resize touch-none items-center border-y-2 border-dashed border-red-400/80 bg-white/30"
          role="slider"
          aria-label="Cut along the dotted line"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(cut * 100)}
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onCutButton();
            }
          }}
        >
          <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold uppercase tracking-widest text-red-500/80">
            Cut here
          </span>
          {/* Scissors cursor */}
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 text-slate-700 transition-opacity"
            style={{ left: `calc(${(cutting ? cut : 0) * 100}% - 12px)` }}
          >
            <Scissors className="h-5 w-5 -scale-x-100" />
          </span>
          {/* Cut trail */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 bg-red-400/30"
            style={{ width: `${cut * 100}%` }}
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
        Drag the scissors across the dotted line — or cut instantly:
      </p>
      <button type="button" onClick={onCutButton} className="btn-primary">
        <Scissors className="h-4 w-4" aria-hidden />
        Cut open
      </button>
    </div>
  );
}
