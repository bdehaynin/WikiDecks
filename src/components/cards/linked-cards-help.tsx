'use client';

/**
 * components/cards/linked-cards-help.tsx
 * ---------------------------------------------------------------------------
 * The "?" beside "Linked cards": a small see-through tile that says what they
 * are and in which order they come. A mouse shows it by hovering and a finger
 * by tapping; a mouse click does nothing.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';

import { cn } from '@/lib/cn';
import { LINKED_ATTACK_BONUS } from '@/lib/linked-cards';

/** The tile spans the nearest positioned ancestor, just above it (or below, without room). */
export function LinkedCardsHelp() {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const tile = useRef<HTMLSpanElement>(null);
  const pointer = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  const [below, setBelow] = useState(false);

  function show() {
    // The window cuts off what sticks out above it.
    const top = button.current?.closest('[role="dialog"]')?.getBoundingClientRect().top ?? 0;
    const room = (button.current?.getBoundingClientRect().top ?? 0) - Math.max(0, top);
    setBelow(room < (tile.current?.offsetHeight ?? 0) + 32);
    setOpen(true);
  }

  // A tap anywhere else closes it. Safari does not focus a tapped button, so blur is not enough.
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!button.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label="About linked cards"
        aria-describedby={id}
        onPointerDown={(event) => {
          pointer.current = event.pointerType;
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') show();
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setOpen(false);
        }}
        onClick={() => {
          const by = pointer.current;
          pointer.current = null;
          if (!by || by === 'mouse') return;
          if (open) setOpen(false);
          else show();
        }}
        // Reached with the keyboard.
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) show();
        }}
        onBlur={() => setOpen(false)}
        className="tap-area relative inline-flex shrink-0 cursor-help rounded-full text-ink-muted transition-colors hover:text-ink"
      >
        <CircleHelp className="h-4 w-4" aria-hidden />
      </button>
      <span
        ref={tile}
        id={id}
        role="tooltip"
        className={cn(
          'absolute inset-x-0 z-30 rounded-xl bg-black/75 px-3.5 py-2.5 text-left text-[13px] font-normal leading-snug text-white shadow-lg ring-1 ring-white/15 backdrop-blur-md transition-opacity',
          below ? 'top-full mt-2' : 'bottom-full mb-2',
          open ? 'opacity-100' : 'pointer-events-none invisible opacity-0',
        )}
      >
        <span className="block">
          Cards closely tied to this one on Wikipedia: its article names them several times or in
          its opening, or both cover a similar subject.
        </span>
        <span className="mt-1.5 block">The ones you own come first, then the closest.</span>
        <span className="mt-1.5 block">
          In a battle deck, linked cards get +{Math.round(LINKED_ATTACK_BONUS * 100)}% attack.
        </span>
      </span>
    </>
  );
}
