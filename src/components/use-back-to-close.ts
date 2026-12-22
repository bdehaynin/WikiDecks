'use client';

/**
 * components/use-back-to-close.ts
 * ---------------------------------------------------------------------------
 * The Back button (or swipe) closes the window that is open instead of
 * leaving the page.
 *
 * Opening a window adds a history entry with the same address. Going back
 * from that entry closes the window. When the window is closed another way,
 * its entry stays (stepping back here could cancel a link the window just
 * followed) and is reused by the next window; if Back is pressed first, the
 * leftover entry is skipped so the press is never lost.
 */

import { useEffect, useRef } from 'react';

const ENTRY = 'wdWindow';
const BASE = 'wdBase';

interface Layer {
  close: () => void;
}

/** Which open window each of our history entries belongs to. */
const owners = new Map<string, Layer>();
/** The entry of ours the browser was last on. */
let currentEntry: string | null = null;
let counter = 0;

function stateOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function entryOf(value: unknown): string | null {
  const id = stateOf(value)[ENTRY];
  return typeof id === 'string' ? id : null;
}

/**
 * The browser's own methods: the Next.js router wraps the ones on
 * `window.history` and would re-render the page. The router's data is copied
 * along, so it recognises the entry when it is reached again.
 */
function write(method: 'pushState' | 'replaceState', state: Record<string, unknown>): void {
  History.prototype[method].call(window.history, state, '');
}

/** True while the browser is on a window's own entry, not on the page under it. */
export function onWindowEntry(): boolean {
  return entryOf(window.history.state) !== null;
}

function claimEntry(layer: Layer): void {
  const here = stateOf(window.history.state);
  const reusable = entryOf(here);
  if (reusable && !owners.has(reusable)) {
    owners.set(reusable, layer);
    currentEntry = reusable;
    return;
  }
  const id = `${Date.now().toString(36)}-${(counter += 1)}`;
  write('replaceState', { ...here, [BASE]: id });
  const { [BASE]: _base, ...rest } = here;
  write('pushState', { ...rest, [ENTRY]: id });
  owners.set(id, layer);
  currentEntry = id;
}

function onPopState(event: PopStateEvent): void {
  const left = currentEntry;
  currentEntry = entryOf(event.state);
  // Only a step back from our entry to the one it was opened on counts.
  if (!left || stateOf(event.state)[BASE] !== left) return;
  const layer = owners.get(left);
  if (!layer) {
    window.history.back();
    return;
  }
  owners.delete(left);
  layer.close();
  // A window that refuses to close (a purchase on its way) keeps its entry.
  setTimeout(() => {
    if (layers.has(layer) && ![...owners.values()].includes(layer)) claimEntry(layer);
  }, 400);
}

const layers = new Set<Layer>();

// Listening from the start, because listeners on the window run in the order
// they were added: a page's own one that closes its window first would make our
// entry look like a leftover to skip, and Back would leave the page.
if (typeof window !== 'undefined') window.addEventListener('popstate', onPopState);

/** Close `onClose`'s window on Back for as long as `open` is true. */
export function useBackToClose(open: boolean, onClose: () => void): void {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    if (!open) return;
    const layer: Layer = { close: () => close.current() };
    layers.add(layer);
    claimEntry(layer);
    return () => {
      layers.delete(layer);
      for (const [id, owner] of owners) if (owner === layer) owners.delete(id);
    };
  }, [open]);
}
