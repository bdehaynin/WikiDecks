/**
 * app/api/market/stats/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/market/stats` - auction-house overview.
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
 * `POST /api/auctions/settle` writes now - both count. Young markets have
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
          error: 'Detailed market history is a WikiDecks PRO perk.',
          code: 'PRO_REQUIRED',
          upgradeUrl: '/pro',
        },
        { status: 403 },
      );
    }
  }

  try {
    // Aggregate in Postgres: returning every listing made this endpoint's
    // memory and transfer cost grow with the entire market on every visit.
    const soonCutoff = new Date(Date.now() + 24 * 3_600_000);
    const active = await prisma.$queryRaw<
      {
        rarity: RarityTier;
        count: number;
        floor: number;
        endingSoon: number;
      }[]
    >`
      SELECT c.rarity, COUNT(*)::int AS count,
        MIN(a."startingBid")::int AS floor,
        COUNT(*) FILTER (WHERE a."expiresAt" <= ${soonCutoff})::int AS "endingSoon"
      FROM auctions a
      JOIN user_cards uc ON uc.id = a."userCardId"
      JOIN cards c ON c.id = uc."cardId"
      WHERE a.status = 'ACTIVE'
      GROUP BY c.rarity
    `;

    const floorByRarity = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, null])) as Record<
      RarityTier,
      number | null
    >;
    const countByRarity = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
      RarityTier,
      number
    >;
    let endingSoon = 0;
    let activeListings = 0;
    for (const bucket of active) {
      countByRarity[bucket.rarity] = bucket.count;
      floorByRarity[bucket.rarity] = bucket.floor;
      endingSoon += bucket.endingSoon;
      activeListings += bucket.count;
    }

    const summary = {
      activeListings,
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
    // The recent-sales list is capped for display only. Statistics must cover
    // every sale in the stated 30-day window, rather than just the latest 20.
    const aggregates = await prisma.$queryRaw<
      {
        rarity: RarityTier;
        count: number;
        avgSold: number;
        minSold: number;
        maxSold: number;
      }[]
    >`
      SELECT c.rarity, COUNT(*)::int AS count,
        ROUND(AVG(a."currentBid"))::int AS "avgSold",
        MIN(a."currentBid")::int AS "minSold",
        MAX(a."currentBid")::int AS "maxSold"
      FROM auctions a
      JOIN user_cards uc ON uc.id = a."userCardId"
      JOIN cards c ON c.id = uc."cardId"
      WHERE a.status IN ('SOLD', 'COMPLETED')
        AND a."updatedAt" >= ${since} AND a."currentBid" > 0
      GROUP BY c.rarity
    `;
    for (const bucket of aggregates) {
      byRarity[bucket.rarity] = {
        count: bucket.count,
        avgSold: bucket.avgSold,
        minSold: bucket.minSold,
        maxSold: bucket.maxSold,
      };
    }

    return NextResponse.json({
      summary,
      detail: {
        windowDays: HISTORY_DAYS,
        salesCount: aggregates.reduce((sum, bucket) => sum + bucket.count, 0),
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
