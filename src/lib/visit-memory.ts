'use client';

/**
 * lib/visit-memory.ts
 * ---------------------------------------------------------------------------
 * Remembers where this visit came from until an account is created, in the
 * page's memory only: nothing is written to the visitor's device, and it is
 * gone when they leave. Signing up with Google leaves the site for a moment, so
 * there the label travels in the address they come back to (`#from=reddit`),
 * which `VisitBeacon` then tidies away.
 */

import { DIRECT, SOURCE_MARK, visitSource, type VisitKind } from './visit-source';

let arrival: { source: string; counts: boolean } | null = null;

/** Read once, on the first page opened: later pages have other addresses. */
function readArrival() {
  if (arrival) return arrival;
  let source: string | null = null;
  try {
    source = visitSource({ url: window.location.href, referrer: document.referrer });
  } catch {
    // An address nobody can read is an unknown source.
  }
  const [navigation] = performance.getEntriesByType?.('navigation') ?? [];
  const type = (navigation as PerformanceNavigationTiming | undefined)?.type;
  arrival = {
    source: source ?? DIRECT,
    // Loading the page again, or going back to it, is the same visit.
    counts: source !== null && type !== 'reload' && type !== 'back_forward',
  };
  return arrival;
}

export function currentSource(): string {
  return readArrival().source;
}

/** One of these per page opened from outside, for visitors without an account. */
export function countArrival(): void {
  if (readArrival().counts) countVisit('visit');
}

export function countVisit(kind: VisitKind): void {
  // Best effort: counting must never get in a visitor's way.
  void fetch('/api/visits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, source: currentSource() }),
    keepalive: true,
  }).catch(() => undefined);
}

/** `path` with the source attached, for the way back from Google. */
export function withSource(path: string): string {
  return path.includes('#') ? path : `${path}${SOURCE_MARK}${encodeURIComponent(currentSource())}`;
}

export function tidyAddress(): void {
  const { hash, pathname, search } = window.location;
  if (hash.startsWith(SOURCE_MARK))
    window.history.replaceState(window.history.state, '', pathname + search);
}
