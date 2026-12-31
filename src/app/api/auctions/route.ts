/**
 * app/api/auctions/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/auctions` - list ACTIVE auctions with card previews.
 * `POST /api/auctions` - list an owned card copy for sale.
 *
 * Body: `{ "userCardId": "...", "startingBid": 100, "durationHours": 72 }`
 * (`minBid` is accepted as an alias for `startingBid`, as is the spec name
 * `startingPrice`). Both write paths delegate to `lib/auctions/engine.ts`.
 *
 * ## The cap is the PRO perk
 *
 * FREE players may hold 5 ACTIVE listings at once, PRO players 10
 * (`TIER_LIMITS`). The count and the insert run in one transaction so a burst
 * of concurrent requests cannot overshoot the cap by more than the race
 * window - and the window is closed further by the per-copy check below.
 *
 * ## One live listing per copy
 *
 * The same `UserCard` cannot back two ACTIVE auctions: the copy check runs
 * inside the same transaction as the insert. (A stricter DB-level guarantee
 * would need a partial unique index, which Prisma cannot express - the
 * application check plus disabled buttons client-side is the pragmatic
 * substitute.)
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, RARITY_SLUGS, RARITY_TIERS } from '@/lib/scoring';
import { createAuction } from '@/lib/auctions/engine';
import { AUCTION_MAX_DURATION_HOURS, parseListingInput } from '@/lib/auctions';
import { parseAuctionSort, parsePriceRange, sortAuctions, withinPriceRange } from '@/lib/market';
import { TIER_LIMITS } from '@/lib/pro';
import { scheduleBotTick } from '@/lib/server/bots';
import { bidCounts } from '@/lib/server/page-counts';
import { inFoundOrder, searchWithin } from '@/lib/server/scoped-search';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

const LIST_LIMIT = 60;
/** Lots ranked per request: only ids, prices and dates, so the window is wide. */
const BOARD_FETCH_LIMIT = 2_000;

export async function GET(request: Request) {
  // Players run by the game do their round (daily coins and guild seats, and
  // every few minutes some listings and bids) after the response; a no-op
  // unless BOTS_ENABLED=1.
  scheduleBotTick();
  const { searchParams } = new URL(request.url);
  const callerId = await getCurrentUserId().catch(() => null);

  const mine = searchParams.get('mine') === '1';
  const pastSales = searchParams.get('pastSales') === '1';
  const rarityParam = searchParams.get('rarity');
  const rarity = (RARITY_TIERS as readonly string[]).includes(rarityParam ?? '')
    ? rarityParam
    : null;
  const sort = parseAuctionSort(searchParams.get('sort'));
  // One lot by id, whatever its status: an open lot page polls it so a bid,
  // an anti-snipe extension or the close shows without leaving the page.
  const lotId = searchParams.get('id')?.trim() || null;
  const priceRange = parsePriceRange({
    minPrice: searchParams.get('minPrice'),
    maxPrice: searchParams.get('maxPrice'),
  });
  const limitParam = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(limitParam) ? limitParam : LIST_LIMIT, 1),
    LIST_LIMIT,
  );
  const offsetParam = Number.parseInt(searchParams.get('offset') ?? '', 10);
  const offset =
    Number.isFinite(offsetParam) && offsetParam > 0 ? Math.min(offsetParam, 1_000_000) : 0;

  if (mine && !callerId) {
    return fail('You must be signed in to view your listings.', 401);
  }
  if (pastSales && !mine) return fail('Past sales are only available to the listing owner.', 400);

  try {
    const cardFilter: {
      rarity?: (typeof RARITY_TIERS)[number];
      id?: { in: string[] };
    } = {};
    if (rarity) cardFilter.rarity = rarity as (typeof RARITY_TIERS)[number];
    const answers = lotId
      ? null
      : await searchWithin(
          searchParams.get('q'),
          mine && callerId ? { soldBy: callerId } : { onSale: true },
        );
    if (answers) cardFilter.id = { in: answers };

    // Whether some lots wait to be closed, so the page only asks for that when there are any.
    const due =
      lotId || mine || offset > 0
        ? null
        : prisma.auction.findFirst({
            where: { status: 'ACTIVE', expiresAt: { lte: new Date() } },
            select: { id: true },
          });

    const rows = await prisma.auction.findMany({
      where: lotId
        ? { id: lotId }
        : {
            status: pastSales ? { in: ['SOLD', 'COMPLETED'] } : 'ACTIVE',
            // A lot past its time is waiting to be settled: nobody can bid on it.
            ...(mine && callerId ? { sellerId: callerId } : { expiresAt: { gt: new Date() } }),
            ...(rarity || answers ? { card: cardFilter } : {}),
          },
      select: {
        id: true,
        cardId: true,
        startingBid: true,
        currentBid: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
      // Fetch wide, then filter + sort in JS: both the effective-price range
      // and ordering have no Prisma equivalent (standing bid with reserve
      // fallback). See lib/market. Boards past the fetch window sort
      // approximately - fine at game scale. Players' lots come first in the
      // window, so the many lots of players run by the game never push a
      // player's lot out of it; past sales take the latest.
      orderBy: pastSales
        ? [{ updatedAt: 'desc' }]
        : [{ seller: { isBot: 'asc' } }, { expiresAt: 'asc' }],
      take: BOARD_FETCH_LIMIT,
    });

    const visibleRows = rows.filter((row) => withinPriceRange(row, priceRange));
    const ranked = pastSales
      ? visibleRows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      : answers && searchParams.get('sort') === 'best'
        ? inFoundOrder(sortAuctions(visibleRows, 'ending'), answers, (row) => row.cardId)
        : sortAuctions(visibleRows, sort);
    const pageIds = ranked.slice(offset, offset + limit).map((row) => row.id);

    // Only the page's lots are read whole.
    const pageRows = pageIds.length
      ? await prisma.auction.findMany({
          where: { id: { in: pageIds } },
          include: {
            card: true,
            userCard: { select: { isShiny: true } },
            seller: { select: { id: true, username: true, isHouse: true } },
            highestBidder: { select: { id: true, username: true } },
          },
        })
      : [];
    const byId = new Map(pageRows.map((row) => [row.id, row]));
    const ordered = pageIds.flatMap((id) => byId.get(id) ?? []);
    const [bids, lotDue] = await Promise.all([bidCounts(pageIds), due]);

    // Lots the caller has bid on, so a tile can say who leads only to players
    // in the race; one indexed read for the page.
    const bidOn = new Set(
      callerId && ordered.length
        ? (
            await prisma.bid.findMany({
              where: { bidderId: callerId, auctionId: { in: ordered.map((row) => row.id) } },
              select: { auctionId: true },
              distinct: ['auctionId'],
            })
          ).map((bid) => bid.auctionId)
        : [],
    );

    return NextResponse.json({
      hasMore: ranked.length > offset + limit,
      ...(lotDue ? { lotsDue: true } : {}),
      auctions: ordered.map((row) => {
        const card = row.card;
        const art = resolveCardImage({
          wikiTitle: card.wikiTitle,
          customImageUrl: card.customImageUrl,
          imageUrl: card.imageUrl,
        });
        return {
          id: row.id,
          status: row.status,
          userCardId: row.userCardId,
          startingBid: row.startingBid,
          buyoutPrice: row.buyoutPrice,
          currentBid: row.currentBid,
          saleFee: row.saleFee,
          highestBidderId: row.highestBidderId,
          highestBidder: row.highestBidder,
          expiresAt: row.expiresAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          bidsCount: bids.get(row.id) ?? 0,
          seller: row.seller,
          isSeller: callerId !== null && callerId === row.sellerId,
          isHighestBidder: callerId !== null && callerId === row.highestBidderId,
          hasBid: bidOn.has(row.id),
          // The caller's own automatic bid limit; a rival's is never sent.
          myMaxBid: callerId !== null && row.proxyBidderId === callerId ? row.proxyCeiling : null,
          card: {
            id: card.id,
            wikiTitle: card.wikiTitle,
            displayTitle: card.displayTitle,
            snippet: card.snippet,
            extract: card.extract,
            imageUrl: art.url,
            rarity: card.rarity,
            rarityLabel: RARITY_LABELS[card.rarity],
            raritySlug: RARITY_SLUGS[card.rarity],
            atk: card.atk,
            def: card.def,
            power: computePower(card.atk, card.def, card.rarity),
            pageviews: card.pageviews,
            isSensitive: card.isSensitive,
            variant: { isFullArt: false, isShiny: row.userCard?.isShiny ?? false },
          },
        };
      }),
    });
  } catch (error) {
    console.error('[auctions] list failed:', error);
    return fail('Could not load auctions.', 500);
  }
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to list an auction.' },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  // Spec alias: `startingPrice` is the seller's reserve, same as
  // `startingBid`. Normalise before the shared parser runs.
  const normalised =
    body.startingBid === undefined && body.minBid === undefined && body.startingPrice !== undefined
      ? { ...body, startingBid: body.startingPrice }
      : body;
  const parsed = parseListingInput(normalised);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'USER_CARD_ID_REQUIRED':
        return fail('userCardId is required.', 400);
      case 'BAD_STARTING_BID':
        return fail('startingBid must be an integer between 1 and 99999 WikiCoins.', 400);
      case 'BAD_BUYOUT':
        return fail(
          'The Buy now price must be at least 20% above the starting price, and at most 2,147,483,647 WikiCoins.',
          400,
        );
      case 'BAD_DURATION':
        return fail(
          `durationHours must be at least 1/6 (10 minutes) and at most ${AUCTION_MAX_DURATION_HOURS}.`,
          400,
        );
    }
  }

  try {
    const result = await createAuction({
      sellerId: userId,
      userCardId: parsed.input.userCardId,
      startingPrice: parsed.input.startingBid,
      buyoutPrice: parsed.input.buyoutPrice,
      durationHours: parsed.input.durationHours,
    });

    switch (result.kind) {
      case 'invalid':
        // Unreachable: the shared parser above already accepted this body,
        // and the engine validates the same rules. Kept so a future rule
        // change on either side surfaces as a 400, not a 500.
        return fail('Invalid listing parameters.', 400);
      case 'not_found':
        return fail('Card copy not found.', 404);
      case 'not_owned':
        // Same shape as not_found would be ideal for privacy, but the caller
        // just named a copy id they presumably saw - 403 is clearer UX here.
        return fail('You can only auction cards you own.', 403);
      case 'favorite_locked':
        return fail('Remove this card from favorites before listing it.', 409, {
          code: 'COPY_FAVORITED',
        });
      case 'battle_locked':
        return fail('This card is in a battle. You can sell it when the battle ends.', 409, {
          code: 'COPY_IN_BATTLE',
          userCardId: parsed.input.userCardId,
        });
      case 'already_listed':
        return fail('That copy is already listed.', 409);
      case 'capped':
        return fail(
          `Listing limit reached (${result.activeCount}/${result.cap} active).` +
            (result.cap < TIER_LIMITS.PRO.maxActiveAuctions
              ? ` PRO members get ${TIER_LIMITS.PRO.maxActiveAuctions} slots.`
              : ''),
          403,
          { code: 'AUCTION_LIMIT', limit: result.cap, upgradeUrl: '/pro' },
        );
      case 'ok':
        await notePlayed(userId);
        return NextResponse.json(
          {
            auction: {
              ...result.auction,
              expiresAt: result.auction.expiresAt.toISOString(),
            },
            activeLimit: result.cap,
          },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[auctions] create failed:', error);
    return fail('Could not create the auction.', 500);
  }
}
