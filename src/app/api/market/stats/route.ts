/**
 * app/api/market/stats/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/market/stats` — auction-house overview.
 *
 * Two tiers of visibility, split by the `detail` flag:
 *
 *   - Summary (public, no session needed): live listing counts, floor prices
 *     per rarity, listings expiring soon. Enough to browse; not enough to
 *     run analytics on.
 *   - Detail (`?detail=1`, PRO only): trailing-30-day sold volume, average /
 *     min / max realised prices per rarity, and the most recent sales.
 *     Anything else gets a 403 with an upgrade hint.
 *
 * "Sold" means `status` in `('SOLD', 'COMPLETED')` with `currentBid > 0` as
 * the realised price. `SOLD` is the legacy settled state, `COMPLETED` what
 * `POST /api/auctions/settle` writes now — both count. Young markets have
 * few sales; empty buckets return zeros rather than errors, so the charts
 * render an honest flat line instead of breaking.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier } from '@/lib/pro';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HISTORY_DAYS = 30;
const RECENT_SALES_LIMIT = 20;

type Bucket = { count: number; avgSold: number; minSold: number; maxSold: number };

function emptyBucket(): Bucket {
  return { count: 0, avgSold: 0, minSold: 0, maxSold: 0 };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const wantsDetail = searchParams.get('detail') === '1';

  if (wantsDetail) {
    const userId = await getCurrentUserId();
    if (!userId) {
      return NextResponse.json({ error: 'Sign in to view market history.' }, { status: 401 });
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { subscriptionTier: true, subscriptionExpiresAt: true },
    });
    if (!user || !isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
      return NextResponse.json(
        {
          error: 'Detailed market history is a WikiMasters PRO perk.',
          code: 'PRO_REQUIRED',
          upgradeUrl: '/pro',
        },
        { status: 403 },
      );
    }
  }

  try {
    const active = await prisma.auction.findMany({
      where: { status: 'ACTIVE' },
      select: {
        startingBid: true,
        expiresAt: true,
        userCard: { select: { card: { select: { rarity: true } } } },
      },
    });

    const floorByRarity = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, null])) as Record<
      RarityTier,
      number | null
    >;
    const countByRarity = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
      RarityTier,
      number
    >;
    let endingSoon = 0;
    const soonCutoff = Date.now() + 24 * 3_600_000;

    for (const listing of active) {
      const tier = listing.userCard.card.rarity;
      countByRarity[tier] += 1;
      if (floorByRarity[tier] === null || listing.startingBid < floorByRarity[tier]) {
        floorByRarity[tier] = listing.startingBid;
      }
      if (listing.expiresAt.getTime() <= soonCutoff) endingSoon += 1;
    }

    const summary = {
      activeListings: active.length,
      endingSoon,
      countByRarity,
      floorByRarity,
    };

    if (!wantsDetail) {
      return NextResponse.json({ summary });
    }

    const since = new Date(Date.now() - HISTORY_DAYS * 86_400_000);
    const sold = await prisma.auction.findMany({
      where: {
        status: { in: ['SOLD', 'COMPLETED'] },
        updatedAt: { gte: since },
        currentBid: { gt: 0 },
      },
      select: {
        currentBid: true,
        updatedAt: true,
        userCard: {
          select: {
            card: { select: { wikiTitle: true, displayTitle: true, rarity: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: RECENT_SALES_LIMIT,
    });

    const byRarity = Object.fromEntries(
      RARITY_TIERS.map((tier) => [tier, emptyBucket()]),
    ) as Record<RarityTier, Bucket>;
    const prices = {} as Record<RarityTier, number[]>;
    for (const tier of RARITY_TIERS) prices[tier] = [];

    for (const sale of sold) {
      prices[sale.userCard.card.rarity].push(sale.currentBid);
    }
    for (const tier of RARITY_TIERS) {
      const bucket = prices[tier];
      if (bucket.length === 0) continue;
      const sum = bucket.reduce((a, b) => a + b, 0);
      byRarity[tier] = {
        count: bucket.length,
        avgSold: Math.round(sum / bucket.length),
        minSold: Math.min(...bucket),
        maxSold: Math.max(...bucket),
      };
    }

    return NextResponse.json({
      summary,
      detail: {
        windowDays: HISTORY_DAYS,
        salesCount: sold.length,
        byRarity,
        recentSales: sold.map((sale) => ({
          title: sale.userCard.card.displayTitle,
          wikiTitle: sale.userCard.card.wikiTitle,
          rarity: sale.userCard.card.rarity,
          price: sale.currentBid,
          soldAt: sale.updatedAt.toISOString(),
        })),
      },
    });
  } catch (error) {
    console.error('[market/stats] failed:', error);
    return NextResponse.json({ error: 'Could not load market stats.' }, { status: 500 });
  }
}
