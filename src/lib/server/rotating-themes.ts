/**
 * lib/server/rotating-themes.ts
 * ---------------------------------------------------------------------------
 * Database side of the weekly rotating themed boosters (`lib/packs/rotation.ts`):
 * keeping each theme's card list built, reading what a theme holds, drawing
 * the cards of one opening and tracking the Super Rare safety net.
 *
 * Only the cron builds the lists (`refreshRotatingThemes`). A rebuild reads
 * every category name: 2-12 s per theme in Production in December 2026, and
 * longer while the catalogue import writes, too slow for a visitor's request.
 * The shop and pack opening read whatever list exists; a theme whose rules
 * changed keeps its old list until the next run, and one never built shows
 * 0 cards and cannot be bought yet.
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

/** Longest rebuild when the caller sets no limit. */
const REBUILD_TIMEOUT_MS = 240_000;

/** Longest a rebuild waits on a lock held by someone else. */
export const LOCK_WAIT_MS = 30_000;

/**
 * Rebuild one theme's card list now. Returns the number of cards in it.
 *
 * `timeoutMs` makes PostgreSQL itself give up on the rebuild: a rebuild still
 * running when Vercel stops the job would otherwise keep going on the
 * database with nobody waiting for it. The old list stays when it gives up,
 * because the delete and the insert are one transaction. A rebuild that waits
 * on a lock gives up after LOCK_WAIT_MS with its own error ("lock timeout"),
 * so the log tells a blocked rebuild from a slow one.
 */
export async function rebuildRotatingTheme(
  theme: RotatingThemeDefinition,
  timeoutMs = REBUILD_TIMEOUT_MS,
): Promise<number> {
  const limit = Math.max(1, Math.floor(timeoutMs));
  return prisma.$transaction(
    async (tx) => {
      // Shown thousands of category names (3,091 for Video Games), PostgreSQL expects most cards to
      // match and compares each of the 2.3 million with every name: over 4 minutes. Planned without
      // them it uses the category index: 7 seconds.
      await tx.$queryRaw`
        SELECT set_config('statement_timeout', ${String(limit)}, true),
          set_config('plan_cache_mode', 'force_generic_plan', true)
      `;
      const lockWait = String(Math.min(limit, LOCK_WAIT_MS));
      await tx.$queryRaw`SELECT set_config('lock_timeout', ${lockWait}, true)`;
      const rows = await tx.$queryRaw<Array<{ written: number }>>`
        SELECT rebuild_rotating_theme_cards(
          ${theme.slug}, ${theme.include}, ${theme.exclude}, ${rotatingThemeRuleHash(theme)}
        ) AS written
      `;
      return Number(rows[0]?.written ?? 0);
    },
    // Prisma gives up on a transaction after 5 s by default, and then undoes a finished rebuild.
    { timeout: limit + 5_000, maxWait: 10_000 },
  );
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
  card."id", card."wikiTitle", card."displayTitle", card."snippet", card."extract",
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

export interface ThemeProgress {
  /** Distinct cards of the theme's list the player owns at least one copy of. */
  owned: number;
  /** As `superRareDryPacks`. */
  dryPacks: number;
  /** As `hasOpenedTheme`. */
  opened: boolean;
}

/**
 * One player's progress on several themes, in two queries however many there
 * are: the pack page asks for every theme on sale each time it opens.
 */
export async function themeProgress(
  userId: string,
  slugs: readonly string[],
): Promise<Map<string, ThemeProgress>> {
  const progress = new Map<string, ThemeProgress>(
    slugs.map((slug) => [slug, { owned: 0, dryPacks: 0, opened: false }]),
  );
  if (slugs.length === 0) return progress;
  const packIds = slugs.map(themedPackId);

  const [ownedRows, packRows] = await Promise.all([
    // The player's cards are matched to the themes first and apart (MATERIALIZED): left to
    // itself Postgres may read every card the player owns from the big `cards` table before.
    prisma.$queryRaw<Array<{ slug: string; owned: number }>>`
      WITH held AS MATERIALIZED (
        SELECT DISTINCT member."theme_slug", member."card_id"
        FROM "user_cards" AS copy
        JOIN "rotating_theme_cards" AS member
          ON member."card_id" = copy."cardId" AND member."theme_slug" = ANY(${slugs}::text[])
        WHERE copy."userId" = ${userId}
      )
      SELECT held."theme_slug" AS slug, COUNT(*)::int AS owned
      FROM held
      JOIN "cards" AS card ON card."id" = held."card_id"
      WHERE NOT card."isSensitive"
      GROUP BY held."theme_slug"
    `,
    prisma.$queryRaw<Array<{ packId: string; dry: number }>>`
      WITH bought AS (
        SELECT purchase."packId", purchase."createdAt", EXISTS (
          SELECT 1
          FROM "pack_purchase_cards" AS slot
          JOIN "cards" AS card ON card."id" = slot."cardId"
          WHERE slot."purchaseId" = purchase."id"
            AND card."rarity" IN ('SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY')
        ) AS lucky
        FROM "pack_purchases" AS purchase
        WHERE purchase."userId" = ${userId} AND purchase."packId" = ANY(${packIds}::text[])
      ), last_lucky AS (
        SELECT "packId", MAX("createdAt") AS at FROM bought WHERE lucky GROUP BY "packId"
      )
      SELECT bought."packId" AS "packId",
        (COUNT(*) FILTER (
          WHERE last_lucky.at IS NULL OR bought."createdAt" > last_lucky.at
        ))::int AS dry
      FROM bought LEFT JOIN last_lucky ON last_lucky."packId" = bought."packId"
      GROUP BY bought."packId"
    `,
  ]);

  for (const row of ownedRows) {
    const entry = progress.get(row.slug);
    if (entry) entry.owned = Number(row.owned);
  }
  const packs = new Map(packRows.map((row) => [row.packId, Number(row.dry)]));
  for (const [slug, entry] of progress) {
    const dry = packs.get(themedPackId(slug));
    entry.opened = dry !== undefined;
    entry.dryPacks = dry ?? 0;
  }
  return progress;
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

/** A list built this recently with the same rules is not built again by a later run. */
export const FRESH_BUILD_HOURS = 20;

/**
 * A theme is not started with less time left than this: a rebuild took 2 to
 * 12 s on the live site in December 2026, much longer while the catalogue
 * import writes to the same database.
 */
export const MIN_REBUILD_MS = 45_000;

/**
 * Longest one theme may take. On 23 Dec 2026 at 21:30 UTC the run's first
 * rebuild (Video Games, 10 s when run alone) was still going when the whole
 * 240 s budget ran out, and no other theme was built. Capped, one stuck theme
 * leaves time for the rest.
 */
export const MAX_THEME_MS = 75_000;

export type RotatingThemeRefresh =
  | { slug: string; status: 'built'; cards: number }
  | { slug: string; status: 'fresh' }
  | { slug: string; status: 'out-of-time' };

export interface RefreshOptions {
  /** Time (ms since epoch) by which every rebuild must have ended. */
  deadline?: number;
  /** Rebuild every theme, even one built a few hours ago. */
  force?: boolean;
  /** Current time in ms; tests replace it. */
  clock?: () => number;
}

/** Themes whose list was built in the last FRESH_BUILD_HOURS with the rules they have now. */
async function freshThemes(themes: readonly RotatingThemeDefinition[]): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<Array<{ slug: string; ruleHash: string }>>`
    SELECT "theme_slug" AS slug, "rule_hash" AS "ruleHash"
    FROM "rotating_theme_builds"
    WHERE "theme_slug" = ANY(${themes.map((theme) => theme.slug)})
      AND "built_at" > LOCALTIMESTAMP - make_interval(hours => ${FRESH_BUILD_HOURS})
  `;
  const hashes = new Map(rows.map((row) => [row.slug, row.ruleHash]));
  const fresh = new Set<string>();
  for (const theme of themes) {
    if (hashes.get(theme.slug) === rotatingThemeRuleHash(theme)) fresh.add(theme.slug);
  }
  return fresh;
}

/**
 * Rebuild the lists of next week's theme and of the themes on sale, one after
 * another. Run daily, so cards added to the catalogue join their themes; it is
 * the only place lists are built.
 *
 * Next week's theme comes first: it is the one that would go on sale empty if
 * the job ran out of time (23 Dec 2026: the job hit Vercel's 300 s limit after
 * the first theme, while the catalogue import ran on the same database). A
 * theme built in the last FRESH_BUILD_HOURS with the same rules is skipped, so
 * the evening catch-up run only builds what the morning run missed. With a
 * deadline, no theme starts without MIN_REBUILD_MS left, and each rebuild is
 * cut off by the database after MAX_THEME_MS or at the deadline, whichever
 * comes first; a skipped or cut-off theme keeps its list.
 */
export async function refreshRotatingThemes(
  now: Date = new Date(),
  options: RefreshOptions = {},
): Promise<RotatingThemeRefresh[]> {
  const clock = options.clock ?? Date.now;
  const next = nextRotatingTheme(now)?.theme;
  const themes: RotatingThemeDefinition[] = next ? [next] : [];
  for (const entry of activeRotation(now)) {
    if (!themes.some((theme) => theme.slug === entry.theme.slug)) themes.push(entry.theme);
  }
  const fresh = options.force ? new Set<string>() : await freshThemes(themes);
  const results: RotatingThemeRefresh[] = [];
  // One theme that fails must not leave the others with an old list, or none.
  let failure: unknown;
  for (const theme of themes) {
    if (fresh.has(theme.slug)) {
      results.push({ slug: theme.slug, status: 'fresh' });
      continue;
    }
    const left = options.deadline === undefined ? undefined : options.deadline - clock();
    if (left !== undefined && left < MIN_REBUILD_MS) {
      results.push({ slug: theme.slug, status: 'out-of-time' });
      continue;
    }
    try {
      const limit = left === undefined ? undefined : Math.min(left, MAX_THEME_MS);
      const cards = await rebuildRotatingTheme(theme, limit);
      results.push({ slug: theme.slug, status: 'built', cards });
    } catch (error) {
      failure ??= error;
    }
  }
  showcaseCache.clear();
  if (failure) throw failure;
  return results;
}
