/**
 * `GET /api/packs/rotation` - the weekly themed boosters on sale now.
 *
 * Public. For each theme: price, guarantee, when it leaves, how many cards it
 * holds per rarity, the per-card rates it really deals, its three best cards
 * and when it next comes back. Also names next Monday's theme.
 */

import { NextResponse } from 'next/server';

import {
  activeRotation,
  getRotatingThemeDefinition,
  nextReleaseOf,
  nextRotatingTheme,
  ROTATING_PACK_GUARANTEE,
  SUPER_RARE_PITY_PACKS,
  toThemedPack,
} from '@/lib/packs/rotation';
import { rotatingThemeShowcase } from '@/lib/server/rotating-themes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    const now = new Date();
    const themes = await Promise.all(
      activeRotation(now).map(async (entry) => {
        const pack = toThemedPack(entry);
        const definition = getRotatingThemeDefinition(pack.slug)!;
        const showcase = await rotatingThemeShowcase(
          definition,
          pack.guarantee ?? ROTATING_PACK_GUARANTEE,
        );
        return {
          ...pack,
          startsAt: entry.startsAt.toISOString(),
          totalCards: showcase.totalCards,
          counts: showcase.counts,
          rates: showcase.rates,
          headline: showcase.headline,
          topCards: showcase.topCards,
          returnsAt: nextReleaseOf(pack.slug, now)?.toISOString() ?? null,
        };
      }),
    );
    const next = nextRotatingTheme(now);
    // Never past Monday's change: a kept answer would offer a pack that just left.
    const untilChange = next ? new Date(next.startsAt).getTime() - now.getTime() : 300_000;
    const fresh = Math.max(1, Math.min(300, Math.floor(untilChange / 1000)));
    return NextResponse.json(
      {
        themes,
        next: next
          ? { slug: next.theme.slug, name: next.theme.name, startsAt: next.startsAt }
          : null,
        pityPacks: SUPER_RARE_PITY_PACKS,
      },
      { headers: { 'Cache-Control': `public, max-age=${Math.min(60, fresh)}, s-maxage=${fresh}` } },
    );
  } catch (error) {
    console.error('[packs/rotation] failed:', error);
    return NextResponse.json({ error: 'Could not load the themed packs.' }, { status: 500 });
  }
}
