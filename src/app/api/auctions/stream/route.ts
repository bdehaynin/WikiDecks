/**
 * app/api/auctions/stream/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/auctions/stream?lots=a,b` - live prices, as server-sent events.
 *
 * Sends where each lot stands, then every change as it lands: price, leader
 * and clock, as a list of lots. `&bids=1` (the open lot) adds the newest bids. The stream ends by
 * itself before the platform's time limit and the browser opens the next one.
 */

import { NextResponse } from 'next/server';

import { MAX_LOTS_FOLLOWED, STREAM_BEAT_MS } from '@/lib/auctions/live';
import { getCurrentUserId } from '@/lib/auth/session';
import { watchLots, type WatchedLot } from '@/lib/server/lot-watch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * What a lot id looks like. All the pages on a server share one query, so an id the
 * database cannot read (a null character) would stop the live prices of everyone.
 */
const LOT_ID = /^[\w-]{1,40}$/;

/** Spread out, so pages opened together do not all come back together. */
const streamLife = () => 240_000 + Math.random() * 40_000;

/** What this player may see: a rival's automatic bid limit is never sent. */
function seenBy(userId: string, lot: WatchedLot) {
  return {
    id: lot.id,
    status: lot.status,
    currentBid: lot.currentBid,
    highestBidderId: lot.highestBidderId,
    highestBidder:
      lot.highestBidderId !== null && lot.leaderName !== null
        ? { id: lot.highestBidderId, username: lot.leaderName }
        : null,
    expiresAt: lot.expiresAt.toISOString(),
    bidsCount: lot.bidsCount,
    isHighestBidder: lot.highestBidderId === userId,
    myMaxBid: lot.proxyBidderId === userId ? lot.proxyCeiling : null,
  };
}

/** The same words for everyone but the leader, so they are written once per change. */
const written = new WeakMap<WatchedLot, { plain?: string; withBids?: string }>();

function message(userId: string, lot: WatchedLot, withBids: boolean): string {
  const write = () =>
    JSON.stringify({ ...seenBy(userId, lot), ...(withBids && lot.bids ? { bids: lot.bids } : {}) });
  if (userId === lot.highestBidderId || userId === lot.proxyBidderId) return write();
  const texts = written.get(lot) ?? {};
  written.set(lot, texts);
  return (texts[withBids ? 'withBids' : 'plain'] ??= write());
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to follow a lot.' }, { status: 401 });
  }
  const query = new URL(request.url).searchParams;
  const lotIds = [...new Set((query.get('lots') ?? '').split(','))].filter(Boolean);
  if (!lotIds.every((id) => LOT_ID.test(id))) {
    return NextResponse.json({ error: 'Auction not found.' }, { status: 404 });
  }
  if (lotIds.length === 0 || lotIds.length > MAX_LOTS_FOLLOWED) {
    return NextResponse.json(
      { error: `Follow between 1 and ${MAX_LOTS_FOLLOWED} lots.` },
      { status: 400 },
    );
  }
  const withBids = query.get('bids') === '1';

  const text = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (message: string) => {
        try {
          controller.enqueue(text.encode(message));
        } catch {
          stop();
        }
      };
      let unwatch = () => {};
      const beat = setInterval(() => send('event: beat\ndata: 1\n\n'), STREAM_BEAT_MS);
      const end = setTimeout(() => stop(), streamLife());
      let stopped = false;
      stop = () => {
        if (stopped) return;
        stopped = true;
        clearInterval(beat);
        clearTimeout(end);
        unwatch();
        try {
          controller.close();
        } catch {
          /* the page already left */
        }
      };
      request.signal.addEventListener('abort', () => stop(), { once: true });
      send('retry: 1000\nevent: beat\ndata: 1\n\n');
      unwatch = watchLots(lotIds, withBids, (lots) =>
        send(`data: [${lots.map((lot) => message(userId, lot, withBids)).join(',')}]\n\n`),
      );
      if (stopped || request.signal.aborted) {
        stop();
        unwatch();
      }
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      // `no-transform`: compression would hold the small messages back.
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
