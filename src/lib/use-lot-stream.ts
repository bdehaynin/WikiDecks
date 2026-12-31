'use client';

/**
 * lib/use-lot-stream.ts
 * ---------------------------------------------------------------------------
 * Live prices for the lots on screen. The server sends each change as it lands
 * (`/api/auctions/stream`).
 *
 * An open stream keeps a server busy, so it closes while the tab is hidden or
 * nobody has touched the page or bid for a while, and opens again at the first
 * sign of the player. The caller keeps its slower reads for those moments and
 * for browsers or networks where the stream does not get through.
 */

import { useCallback, useEffect, useRef } from 'react';

import type { AuctionBidView, LotStanding } from '@/lib/api-client';
import { MAX_LOTS_FOLLOWED, STREAM_BEAT_MS } from '@/lib/auctions/live';

export type LotUpdate = Omit<LotStanding, 'hasBid'> & { bids?: AuctionBidView[] };

/** No touch and no bid for this long: the page is probably forgotten. */
const IDLE_MS = 5 * 60_000;
/** Refused or cut for good (signed out, a restart): try again after this. */
const REOPEN_MS = 15_000;
const SIGNS = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const;

/** Returns a check that tells whether prices are arriving by themselves right now. */
export function useLotStream(
  lotIds: string[],
  withBids: boolean,
  onLot: (lot: LotUpdate) => void,
): () => boolean {
  const onLotRef = useRef(onLot);
  onLotRef.current = onLot;
  const heardAt = useRef(0);
  // Sorted: a list in another order is the same stream.
  const lots = lotIds.slice(0, MAX_LOTS_FOLLOWED).sort().join(',');

  useEffect(() => {
    if (!lots || typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    let reopen: number | undefined;
    let touchedAt = Date.now();
    const close = () => {
      window.clearTimeout(reopen);
      reopen = undefined;
      source?.close();
      source = null;
      heardAt.current = 0;
    };
    const open = () => {
      if (source || reopen !== undefined || document.hidden) return;
      const stream = new EventSource(
        `/api/auctions/stream?lots=${encodeURIComponent(lots)}${withBids ? '&bids=1' : ''}`,
      );
      source = stream;
      stream.addEventListener('beat', () => (heardAt.current = Date.now()));
      stream.onmessage = (event: MessageEvent<string>) => {
        // Closed while this message was on its way: the page shows other lots now.
        if (source !== stream) return;
        heardAt.current = Date.now();
        touchedAt = Date.now();
        for (const lot of JSON.parse(event.data) as LotUpdate[]) onLotRef.current(lot);
      };
      stream.onerror = () => {
        heardAt.current = 0;
        // The browser comes back by itself after a cut, but not after a refusal.
        if (source !== stream || stream.readyState !== EventSource.CLOSED) return;
        close();
        reopen = window.setTimeout(() => {
          reopen = undefined;
          open();
        }, REOPEN_MS);
      };
    };
    const touched = () => {
      touchedAt = Date.now();
      open();
    };
    const shown = () => (document.hidden ? close() : touched());
    const idle = window.setInterval(() => {
      if (Date.now() - touchedAt > IDLE_MS) close();
    }, 30_000);
    open();
    for (const sign of SIGNS) window.addEventListener(sign, touched, { passive: true });
    document.addEventListener('visibilitychange', shown);
    return () => {
      close();
      window.clearInterval(idle);
      for (const sign of SIGNS) window.removeEventListener(sign, touched);
      document.removeEventListener('visibilitychange', shown);
    };
  }, [lots, withBids]);

  return useCallback(() => Date.now() - heardAt.current < 2.5 * STREAM_BEAT_MS, []);
}
