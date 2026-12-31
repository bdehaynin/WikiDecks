/**
 * lib/server/lot-watch.ts
 * ---------------------------------------------------------------------------
 * Tells every open Auction House page about a new price the moment it lands.
 *
 * One loop per server looks at all the lots its players have on screen, in one
 * small query, several times a second, and hands each change to the pages showing
 * that lot. The database does the same work for 10 viewers as for 1,000, where
 * pages asking by themselves cost one query each. It is told what this server
 * already knows and sends back only the lots that differ: sending them all, 7 times
 * a second, came to 340 GB a month for a server with 300 lots on screen. The loop
 * stops with the last page.
 */

import { Prisma } from '@/generated/prisma/client';
import { NEWEST_BIDS_SENT } from '@/lib/auctions/live';
import { prisma } from '@/lib/prisma';
import { newestBids, type LotBid } from '@/lib/server/lot-bids';

const LOOK_EVERY_MS = 150;
const LOOK_AFTER_ERROR_MS = 2_000;
/** Bids landing on this server bring the next look forward, but not closer than this. */
const LOOK_GAP_MS = 50;
/** A board shows up to 120 lots: its changes go out together, this far apart. */
const BOARD_EVERY_MS = 500;

/** A lot as the database has it. The proxy fields are private to their owner. */
export interface WatchedLot {
  id: string;
  status: string;
  currentBid: number;
  highestBidderId: string | null;
  leaderName: string | null;
  expiresAt: Date;
  bidsCount: number;
  proxyBidderId: string | null;
  proxyCeiling: number | null;
  /** The newest bids, only when a page on this server shows the bid history. */
  bids?: LotBid[];
}

interface Viewer {
  withBids: boolean;
  tell: (lots: WatchedLot[]) => void;
  /** Lots that moved since this page was last told. */
  news: Set<string>;
  toldAt: number;
}

const viewers = new Map<string, Set<Viewer>>();
const known = new Map<string, WatchedLot>();
const waiting = new Set<Viewer>();
let running = false;
let wake: (() => void) | null = null;
let lookAgain = false;

/** Tells `tell` where each lot stands now, then at every change, until the returned stop. */
export function watchLots(
  lotIds: string[],
  withBids: boolean,
  tell: (lots: WatchedLot[]) => void,
): () => void {
  const viewer: Viewer = { withBids, tell, news: new Set(), toldAt: 0 };
  const ready: WatchedLot[] = [];
  for (const id of lotIds) {
    const set = viewers.get(id) ?? new Set<Viewer>();
    set.add(viewer);
    viewers.set(id, set);
    const lot = known.get(id);
    if (!lot || (withBids && !lot.bids)) known.delete(id);
    else ready.push(lot);
  }
  if (ready.length > 0) tell(ready);
  if (!running) void run();
  else lookNow();
  return () => {
    waiting.delete(viewer);
    for (const id of lotIds) {
      const set = viewers.get(id);
      set?.delete(viewer);
      if (set?.size === 0) {
        viewers.delete(id);
        known.delete(id);
      }
    }
    if (viewers.size === 0) lookNow();
  };
}

/** A bid just landed on this server: look now instead of at the next turn. */
export function lookNow(): void {
  lookAgain = true;
  wake?.();
}

async function run(): Promise<void> {
  running = true;
  while (viewers.size > 0) {
    lookAgain = false;
    const lookedAt = Date.now();
    let pause = LOOK_EVERY_MS;
    try {
      await look();
      tellWaiting();
    } catch (error) {
      console.error('[lot-watch] could not read the lots:', error);
      pause = LOOK_AFTER_ERROR_MS;
    }
    if (lookAgain && pause === LOOK_EVERY_MS) pause = LOOK_GAP_MS;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, pause);
      if (pause !== LOOK_EVERY_MS) return;
      wake = () => {
        clearTimeout(timer);
        setTimeout(resolve, Math.max(0, lookedAt + LOOK_GAP_MS - Date.now()));
      };
    });
    wake = null;
  }
  running = false;
}

function same(lot: WatchedLot | undefined, row: WatchedLot): boolean {
  return (
    lot !== undefined &&
    lot.currentBid === row.currentBid &&
    lot.status === row.status &&
    lot.highestBidderId === row.highestBidderId &&
    lot.expiresAt.getTime() === row.expiresAt.getTime() &&
    lot.proxyBidderId === row.proxyBidderId &&
    lot.proxyCeiling === row.proxyCeiling
  );
}

async function look(): Promise<void> {
  const ids = [...viewers.keys()];
  const before = ids.map((id) => known.get(id));
  // The price before the bids below: a history may be ahead of it, never behind.
  const rows = await prisma.$queryRaw<WatchedLot[]>(Prisma.sql`
    SELECT a.id, a.status::text AS status, a."currentBid", a."highestBidderId", a."expiresAt",
           a."proxyBidderId", a."proxyCeiling",
           (SELECT u.username FROM users u WHERE u.id = a."highestBidderId") AS "leaderName",
           (SELECT count(*)::int FROM bids b WHERE b."auctionId" = a.id) AS "bidsCount"
    FROM unnest(
      ${ids}::text[],
      ${before.map((lot) => lot?.status ?? null)}::text[],
      ${before.map((lot) => lot?.currentBid ?? null)}::int[],
      ${before.map((lot) => lot?.highestBidderId ?? null)}::text[],
      ${before.map((lot) => lot?.expiresAt.toISOString().slice(0, -1) ?? null)}::text[],
      ${before.map((lot) => lot?.proxyBidderId ?? null)}::text[],
      ${before.map((lot) => lot?.proxyCeiling ?? null)}::int[]
    ) AS seen(id, status, bid, leader, ends, proxy, ceiling)
    JOIN auctions a ON a.id = seen.id
    WHERE (a.status::text, a."currentBid", a."highestBidderId", a."expiresAt", a."proxyBidderId",
           a."proxyCeiling")
      IS DISTINCT FROM
      (seen.status, seen.bid, seen.leader, seen.ends::timestamp, seen.proxy, seen.ceiling)`);
  const lots = rows.filter((row) => !same(known.get(row.id), row));
  if (lots.length === 0) return;
  const withBids = lots
    .map((lot) => lot.id)
    .filter((id) => [...(viewers.get(id) ?? [])].some((viewer) => viewer.withBids));
  const bids = await newestBids(withBids, NEWEST_BIDS_SENT);
  for (const lot of lots) {
    const watching = viewers.get(lot.id);
    if (!watching) continue;
    const newest = bids.get(lot.id);
    known.set(lot.id, newest ? { ...lot, bids: newest } : lot);
    for (const viewer of watching) {
      viewer.news.add(lot.id);
      waiting.add(viewer);
    }
  }
}

function tellWaiting(): void {
  const now = Date.now();
  for (const viewer of waiting) {
    if (!viewer.withBids && now - viewer.toldAt < BOARD_EVERY_MS) continue;
    waiting.delete(viewer);
    const lots = [...viewer.news].flatMap((id) => known.get(id) ?? []);
    viewer.news.clear();
    viewer.toldAt = now;
    if (lots.length > 0) viewer.tell(lots);
  }
}
