/**
 * lib/server/rotating-theme-imports.ts
 * ---------------------------------------------------------------------------
 * Queues articles from the rotating themes' own Wikipedia categories for the
 * daily catalogue import (`scheduled-catalogue-enrichment.ts`), which imports
 * them before it walks the source index. Most are little-read articles, so
 * they become the Commons and Uncommons a narrow theme otherwise lacks. The
 * daily rotating-themes cron then adds the new cards to their theme.
 *
 * Runs as the restricted catalogue worker role: it reads the built themes and
 * the cards, and writes only to `rotating_theme_import_queue`.
 */

import type { Client } from 'pg';
import { z } from 'zod';

import {
  pickThemeImports,
  themeSeedSkipReason,
  themesToSeed,
  THEME_SEED_CATEGORIES,
  THEME_SEED_LIMIT,
  type CategoryMembers,
} from '@/lib/packs/theme-imports';
import type { RotatingThemeDefinition } from '@/lib/packs/rotation';
import {
  fetchMediaWikiJson,
  isPlausibleTitle,
  WikipediaBudgetExceededError,
} from '@/lib/wikipedia';

/** The part of a `pg` client this module uses. */
export type QueryClient = Pick<Client, 'query'>;

export interface ThemeSeedResult {
  slug: string;
  queued: number;
  skipped?: 'not-built' | 'full' | 'recent' | 'no-categories';
}

const categoryMembersSchema = z.object({
  query: z
    .object({
      categorymembers: z.array(z.object({ title: z.string() }).passthrough()).optional(),
    })
    .optional(),
});

/** Article titles directly in one Wikipedia category (one page of up to 500). */
export async function listCategoryArticles(category: string): Promise<string[]> {
  const data = await fetchMediaWikiJson(
    {
      list: 'categorymembers',
      cmtitle: `Category:${category}`,
      cmnamespace: '0',
      cmtype: 'page',
      cmlimit: '500',
    },
    categoryMembersSchema,
    { cache: false },
  );
  return (data.query?.categorymembers ?? []).map((member) => member.title);
}

/** The theme categories its cards carry most, largest first. */
async function themeCategories(
  client: QueryClient,
  theme: RotatingThemeDefinition,
): Promise<string[]> {
  const rows = await client.query<{ category: string }>(
    `SELECT category, count(*) AS cards
     FROM rotating_theme_cards AS member
     JOIN cards AS card ON card.id = member.card_id
     CROSS JOIN LATERAL unnest(card.categories) AS category
     WHERE member.theme_slug = $1
       AND category ~* $2
       AND (coalesce($3, '') = '' OR category !~* $3)
     GROUP BY category
     ORDER BY cards DESC, category
     LIMIT $4`,
    [theme.slug, theme.include, theme.exclude, THEME_SEED_CATEGORIES],
  );
  return rows.rows.map((row) => row.category);
}

async function seedTheme(
  client: QueryClient,
  theme: RotatingThemeDefinition,
  now: Date,
  listMembers: (category: string) => Promise<string[]>,
): Promise<ThemeSeedResult> {
  const state = await client.query<{
    built: boolean;
    low_tier_cards: string | number;
    last_queued_at: Date | null;
  }>(
    `SELECT
       EXISTS (SELECT 1 FROM rotating_theme_builds WHERE theme_slug = $1) AS built,
       (SELECT count(*) FROM rotating_theme_cards AS member
          JOIN cards AS card ON card.id = member.card_id
         WHERE member.theme_slug = $1 AND card.rarity IN ('COMMON', 'PC')) AS low_tier_cards,
       (SELECT max(queued_at) FROM rotating_theme_import_queue WHERE theme_slug = $1) AS last_queued_at`,
    [theme.slug],
  );
  const row = state.rows[0];
  const skipped = themeSeedSkipReason({
    built: Boolean(row?.built),
    lowTierCards: Number(row?.low_tier_cards ?? 0),
    lastQueuedAt: row?.last_queued_at ? new Date(row.last_queued_at) : null,
    now,
  });
  if (skipped) return { slug: theme.slug, queued: 0, skipped };

  const categories = await themeCategories(client, theme);
  if (!categories.length) return { slug: theme.slug, queued: 0, skipped: 'no-categories' };

  const members: CategoryMembers[] = [];
  for (const category of categories) {
    try {
      members.push({ category, titles: await listMembers(category) });
    } catch (error) {
      // Out of requests for this run: stop here, the next run picks the theme up again.
      if (error instanceof WikipediaBudgetExceededError) throw error;
      // One category that cannot be listed does not stop the others.
    }
  }
  const titles = [...new Set(members.flatMap((entry) => entry.titles))];
  if (!titles.length) return { slug: theme.slug, queued: 0 };

  const known = await client.query<{ title: string }>(
    `SELECT "wikiTitle" AS title FROM cards WHERE "wikiTitle" = ANY($1::text[])
     UNION
     SELECT wiki_title AS title FROM rotating_theme_import_queue
      WHERE theme_slug = $2 AND wiki_title = ANY($1::text[])`,
    [titles, theme.slug],
  );
  const picks = pickThemeImports(
    members,
    new Set(known.rows.map((entry) => entry.title)),
    THEME_SEED_LIMIT,
    isPlausibleTitle,
  );
  if (!picks.length) return { slug: theme.slug, queued: 0 };

  const inserted = await client.query(
    `INSERT INTO rotating_theme_import_queue (theme_slug, wiki_title, source_category)
     SELECT $1, picked.title, picked.category
     FROM unnest($2::text[], $3::text[]) AS picked(title, category)
     ON CONFLICT DO NOTHING`,
    [theme.slug, picks.map((pick) => pick.wikiTitle), picks.map((pick) => pick.sourceCategory)],
  );
  return { slug: theme.slug, queued: inserted.rowCount ?? 0 };
}

/**
 * Queue articles for the themes on sale and next week's theme that still have
 * too few Commons and Uncommons. Each theme is listed at most once every few
 * days. Wikipedia requests go through the caller's request budget.
 */
export async function seedRotatingThemeImports(
  client: QueryClient,
  options: { now?: Date; listMembers?: (category: string) => Promise<string[]> } = {},
): Promise<ThemeSeedResult[]> {
  const now = options.now ?? new Date();
  const listMembers = options.listMembers ?? listCategoryArticles;
  const results: ThemeSeedResult[] = [];
  for (const theme of themesToSeed(now)) {
    results.push(await seedTheme(client, theme, now, listMembers));
  }
  return results;
}

/**
 * Take up to `limit` queued articles that have no card yet, oldest first, and
 * mark them picked so a failed or unavailable article is not tried every day.
 */
export async function takeQueuedThemeImports(
  client: QueryClient,
  limit: number,
): Promise<string[]> {
  if (limit <= 0) return [];
  const picked = await client.query<{ wiki_title: string }>(
    `UPDATE rotating_theme_import_queue AS queued
     SET attempted_at = CURRENT_TIMESTAMP
     FROM (
       SELECT pending.theme_slug, pending.wiki_title
       FROM rotating_theme_import_queue AS pending
       WHERE pending.attempted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM cards WHERE cards."wikiTitle" = pending.wiki_title)
       ORDER BY pending.queued_at, pending.theme_slug, pending.wiki_title
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     ) AS chosen
     WHERE queued.theme_slug = chosen.theme_slug AND queued.wiki_title = chosen.wiki_title
     RETURNING queued.wiki_title`,
    [limit],
  );
  return [...new Set(picked.rows.map((row) => row.wiki_title))];
}
