/**
 * lib/server/rotating-themes.ts
 * ---------------------------------------------------------------------------
 * Database side of the weekly rotating themed boosters (`lib/packs/rotation.ts`):
 * keeping each theme's card list built, reading what a theme holds, drawing
 * the cards of one opening and tracking the Super Rare safety net.
 *
 * Only the daily cron builds the lists (`refreshRotatingThemes`). A rebuild
 * reads every category name: 2-10 s per theme in Production in December
 * 2026, too slow for a visitor's request. The shop and pack opening read
 * whatever list exists; a theme whose rules changed keeps its old list until
 * the next run, and one never built shows 0 cards and cannot be bought yet.
 * After a deploy that adds or changes a theme on sale, run the cron by hand
 * (Vercel project, Settings, Cron Jobs, Run).
 */

import { Prisma } from '@/generated/prisma/client';

import { resolveCardImage } from '@/lib/artwork-overrides';
import { prisma } from '@/lib/prisma';
import { createRandom, hashSeed } from '@/lib/packs';
import {
  activeRotation,
  nextRotatingTheme,
  rotatingThemeRuleHash,
  simulateRotatingRates,
  SUPER_RARE_PITY_PACKS,
  type RotatingThemeDefinition,
  type TierCounts,
} from '@/lib/packs/rotation';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import type { ThemedPackCard } from './themed-pack-purchase';

/** Purchases of a themed pack are recorded under this pack id. */
export function themedPackId(slug: string): string {
  return `themed:${slug}`;
}

/** Rebuild one theme's card list now. Returns the number of cards in it. */
export async function rebuildRotatingTheme(theme: RotatingThemeDefinition): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ written: number }>>`
    SELECT rebuild_rotating_theme_cards(
      ${theme.slug}, ${theme.include}, ${theme.exclude}, ${rotatingThemeRuleHash(theme)}
    ) AS written
  `;
  return Number(rows[0]?.written ?? 0);
}

/** Cards per rarity in a theme's list. */
export async function rotatingThemeCounts(slug: string): Promise<TierCounts> {
  const rows = await prisma.$queryRaw<Array<{ rarity: RarityTier; count: number }>>`
    SELECT "rarity", COUNT(*)::int AS count
    FROM "rotating_theme_cards"
    WHERE "theme_slug" = ${slug}
    GROUP BY "rarity"
  `;
  return Object.fromEntries(rows.map((row) => [row.rarity, Number(row.count)])) as TierCounts;
}

const CARD_COLUMNS = Prisma.sql`
  card."id", card."wikiTitle", card."displayTitle", card."snippet",
  card."isSensitive", card."imageUrl", card."customImageUrl", card."pageUrl",
  card."rarity", card."atk", card."def", card."pageviews", card."categories"
`;

/** Cards picked beyond the ones a tier needs. */
const SPARE_PICKS = 20;

/**
 * Distinct random cards of one opening, one per planned tier. Returns them in
 * the plan's slot order, or null if the theme ran short (its list changed
 * between counting and drawing).
 *
 * Narrow themes hold few Commons (28 for Superheroes in December 2026), so a
 * player would soon pull the same ones again. Common slots therefore deal
 * Commons the player does not own yet first, then any Common. Rarer tiers
 * stay fully random.
 *
 * The cards are picked from the theme's list alone, then read. A card that
 * changed rarity or was flagged since the list was built is passed over, which
 * is what the spare picks are for.
 */
export async function drawRotatingThemeCards(
  slug: string,
  tiers: readonly RarityTier[],
  seed: string,
  userId?: string,
): Promise<ThemedPackCard[] | null> {
  const wanted = new Map<RarityTier, number>();
  for (const tier of tiers) wanted.set(tier, (wanted.get(tier) ?? 0) + 1);

  const byTier = new Map<RarityTier, ThemedPackCard[]>();
  for (const [tier, count] of wanted) {
    const newFirst =
      tier === 'COMMON' && userId
        ? Prisma.sql`EXISTS (
            SELECT 1 FROM "user_cards" AS owned
            WHERE owned."userId" = ${userId} AND owned."cardId" = member."card_id"
          ),`
        : Prisma.empty;
    const rows = await prisma.$queryRaw<ThemedPackCard[]>`
      WITH picked AS MATERIALIZED (
        SELECT member."card_id", ROW_NUMBER() OVER (
          ORDER BY ${newFirst} md5(member."card_id" || ${seed}), member."card_id"
        ) AS place
        FROM "rotating_theme_cards" AS member
        WHERE member."theme_slug" = ${slug} AND member."rarity" = ${tier}::"Rarity"
        ORDER BY place
        LIMIT ${count + SPARE_PICKS}
      )
      SELECT ${CARD_COLUMNS}
      FROM picked
      JOIN "cards" AS card ON card."id" = picked."card_id"
      WHERE card."rarity" = ${tier}::"Rarity" AND NOT card."isSensitive"
      ORDER BY picked.place
      LIMIT ${count}
    `;
    if (rows.length < count) return null;
    byTier.set(tier, rows);
  }
  return tiers.map((tier) => byTier.get(tier)!.shift()!);
}

/**
 * Packs of this theme the player opened since their last Super Rare or better
 * from it (all of them when they never had one).
 */
export async function superRareDryPacks(userId: string, slug: string): Promise<number> {
  const packId = themedPackId(slug);
  const rows = await prisma.$queryRaw<Array<{ dry: number }>>`
    SELECT COUNT(*)::int AS dry
    FROM "pack_purchases" AS purchase
    WHERE purchase."userId" = ${userId}
      AND purchase."packId" = ${packId}
      AND purchase."createdAt" > COALESCE((
        SELECT MAX(lucky."createdAt")
        FROM "pack_purchases" AS lucky
        JOIN "pack_purchase_cards" AS slot ON slot."purchaseId" = lucky."id"
        JOIN "cards" AS card ON card."id" = slot."cardId"
        WHERE lucky."userId" = ${userId}
          AND lucky."packId" = ${packId}
          AND card."rarity" IN ('SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY')
      ), 'epoch'::timestamp)
  `;
  return Number(rows[0]?.dry ?? 0);
}

/**
 * True when this opening is the player's `SUPER_RARE_PITY_PACKS`-th pack of
 * the theme in a row without a Super Rare or better.
 */
export async function superRarePityDue(userId: string, slug: string): Promise<boolean> {
  return (await superRareDryPacks(userId, slug)) >= SUPER_RARE_PITY_PACKS - 1;
}

/** True once the player has bought any pack of this theme. */
export async function hasOpenedTheme(userId: string, slug: string): Promise<boolean> {
  const purchase = await prisma.packPurchase.findFirst({
    where: { userId, packId: themedPackId(slug) },
    select: { id: true },
  });
  return purchase !== null;
}

/** Distinct cards of the theme's list the player owns at least one copy of. */
export async function rotatingThemeOwnedCount(userId: string, slug: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ owned: number }>>`
    SELECT COUNT(DISTINCT member."card_id")::int AS owned
    FROM "rotating_theme_cards" AS member
    JOIN "cards" AS card ON card."id" = member."card_id"
    JOIN "user_cards" AS copy ON copy."cardId" = member."card_id" AND copy."userId" = ${userId}
    WHERE member."theme_slug" = ${slug} AND NOT card."isSensitive"
  `;
  return Number(rows[0]?.owned ?? 0);
}

export interface HeadlineCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  rarity: RarityTier;
  imageUrl: string | null;
}

/** The theme's rarest, most-read cards, best first: shown in the shop. */
export async function rotatingThemeTopCards(slug: string, limit = 3): Promise<HeadlineCard[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      wikiTitle: string;
      displayTitle: string;
      rarity: RarityTier;
      imageUrl: string | null;
      customImageUrl: string | null;
    }>
  >`
    SELECT card."id", card."wikiTitle", card."displayTitle", card."rarity",
      card."imageUrl", card."customImageUrl"
    FROM "rotating_theme_cards" AS member
    JOIN "cards" AS card ON card."id" = member."card_id"
    WHERE member."theme_slug" = ${slug} AND NOT card."isSensitive"
      -- Only the tiers the top cards can come from, not the whole theme.
      AND member."rarity" >= (
        SELECT MIN(top."rarity") FROM (
          SELECT "rarity" FROM "rotating_theme_cards"
          WHERE "theme_slug" = ${slug} ORDER BY "rarity" DESC LIMIT ${limit}
        ) AS top
      )
    ORDER BY card."rarity" DESC, card."pageviews" DESC, card."id"
    LIMIT ${limit}
  `;
  return rows.map((row) => ({
    id: row.id,
    wikiTitle: row.wikiTitle,
    displayTitle: row.displayTitle,
    rarity: row.rarity,
    imageUrl: resolveCardImage({
      wikiTitle: row.wikiTitle,
      customImageUrl: row.customImageUrl,
      imageUrl: row.imageUrl,
    }).url,
  }));
}

export interface RotatingThemeShowcase {
  slug: string;
  counts: TierCounts;
  totalCards: number;
  /** Per-card rates this theme really deals (percent). */
  rates: Record<RarityTier, number>;
  headline: HeadlineCard | null;
  /** The three rarest, most-read cards, best first. */
  topCards: HeadlineCard[];
}

const SHOWCASE_TTL_MS = 10 * 60 * 1000;
const showcaseCache = new Map<string, { expires: number; value: RotatingThemeShowcase }>();

/**
 * What the shop shows about one theme: its size, real rates and headline card.
 * Reads the list the daily cron built and never rebuilds it (see the header).
 */
export async function rotatingThemeShowcase(
  theme: RotatingThemeDefinition,
  guarantee: RarityTier,
): Promise<RotatingThemeShowcase> {
  const key = `${theme.slug}:${guarantee}`;
  const cached = showcaseCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const [counts, topCards] = await Promise.all([
    rotatingThemeCounts(theme.slug),
    rotatingThemeTopCards(theme.slug, 3),
  ]);
  const rates = simulateRotatingRates(
    counts,
    guarantee,
    createRandom(hashSeed(`rates:${theme.slug}:${guarantee}`)),
  );
  const value: RotatingThemeShowcase = {
    slug: theme.slug,
    counts,
    totalCards: RARITY_TIERS.reduce((sum, tier) => sum + (counts[tier] ?? 0), 0),
    rates,
    headline: topCards[0] ?? null,
    topCards,
  };
  showcaseCache.set(key, { expires: Date.now() + SHOWCASE_TTL_MS, value });
  return value;
}

/**
 * Rebuild the lists of the themes on sale and of next week's theme, one after
 * another. Run daily, so cards added to the catalogue join their themes; it is
 * the only place lists are built. Next week's theme is built days before it
 * goes on sale.
 */
export async function refreshRotatingThemes(now: Date = new Date()) {
  const themes = [
    ...activeRotation(now).map((entry) => entry.theme),
    nextRotatingTheme(now)?.theme,
  ].filter((theme): theme is RotatingThemeDefinition => theme !== undefined);
  const results: Array<{ slug: string; cards: number }> = [];
  // One theme that fails must not leave the others with an old list, or none.
  let failure: unknown;
  for (const theme of themes) {
    try {
      results.push({ slug: theme.slug, cards: await rebuildRotatingTheme(theme) });
    } catch (error) {
      failure ??= error;
    }
  }
  showcaseCache.clear();
  if (failure) throw failure;
  return results;
}
