/**
 * app/api/market/history/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/market/history` - realised price history.
 *
 * Query parameters:
 *   cardId=<id>   per-card history; omit for the global recent-sales feed
 *   limit=<n>     caps the global feed; per-card history returns the full
 *                 trailing 30-day window regardless of this parameter
 *
 * Reads `market_sales` rows written by auction settlement, newest first, with
 * count / average / min / max aggregates so the marketplace chart can render
 * without crunching points in the browser. Per card, `onSale` is the price of
 * the cheapest copy up for auction right now.
 *
 * Public: market data used to be a PRO perk and is now free for everyone,
 * signed in or not, so any player can price a card before buying or selling.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HISTORY_DAYS = 30;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/** The cheapest copy up for auction right now: the price it stands at, or null. */
async function cheapestOnSale(cardId: string): Promise<number | null> {
  const lots = await prisma.auction
    .findMany({
      where: { cardId, status: 'ACTIVE', expiresAt: { gt: new Date() } },
      select: { startingBid: true, currentBid: true },
    })
    // Past prices are worth showing without it.
    .catch(() => []);
  return lots.length ? Math.min(...lots.map((lot) => lot.currentBid || lot.startingBid)) : null;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const cardId = searchParams.get('cardId')?.trim() || null;
  const limitParam = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(limitParam) ? limitParam : DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );

  try {
    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000);
    if (cardId) {
      const card = await prisma.card.findUnique({
        where: { id: cardId },
        select: { id: true, displayTitle: true, rarity: true },
      });
      if (!card) {
        return NextResponse.json({ error: 'Card not found.' }, { status: 404 });
      }
    }

    const onSale = cardId ? cheapestOnSale(cardId) : null;
    const sales = await prisma.marketSale.findMany({
      where: {
        ...(cardId ? { cardId } : {}),
        soldAt: { gte: since },
      },
      select: {
        price: true,
        soldAt: true,
        card: { select: { displayTitle: true, wikiTitle: true, rarity: true } },
      },
      orderBy: { soldAt: 'desc' },
      ...(cardId ? {} : { take: limit }),
    });

    const prices = sales.map((sale) => sale.price);
    const sum = prices.reduce((a, b) => a + b, 0);

    return NextResponse.json({
      cardId,
      windowDays: HISTORY_DAYS,
      stats: {
        count: sales.length,
        avgSold: sales.length > 0 ? Math.round(sum / sales.length) : 0,
        minSold: sales.length > 0 ? Math.min(...prices) : 0,
        maxSold: sales.length > 0 ? Math.max(...prices) : 0,
      },
      points: sales.map((sale) => ({
        price: sale.price,
        soldAt: sale.soldAt.toISOString(),
        title: sale.card.displayTitle,
        wikiTitle: sale.card.wikiTitle,
        rarity: sale.card.rarity,
      })),
      ...(onSale ? { onSale: await onSale } : {}),
    });
  } catch (error) {
    console.error('[market/history] failed:', error);
    return NextResponse.json({ error: 'Could not load price history.' }, { status: 500 });
  }
}
