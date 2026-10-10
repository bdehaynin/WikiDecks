/**
 * lib/categories/navbox.ts
 * ---------------------------------------------------------------------------
 * Navbox-based set resolution: each card joins the largest, most-read
 * navigation template ("v-t-e" table) among its article's real navboxes,
 * falling back to the primary-category resolver when none qualifies.
 *
 * ## Why not `tltemplates=Template:Navbox`
 *
 * That filter only matches a template literally titled "Navbox". Real
 * navboxes (`Template:Nobel laureates in Physics`, …) merely *use*
 * `{{Navbox}}` as their metatemplate, so discovery instead lists every
 * transcluded template (`prop=templates`), keeps the ones whose wikitext
 * invokes the metatemplate, and drops known structural templates
 * (authority control, taxon bars, maintenance banners).
 *
 * ## Cost model
 *
 * Three batched round-trips per article worst case (templates, wikitext
 * content in 50-title batches, first page of `embeddedin` members), all
 * through the shared cached/throttled fetcher - and template checks plus
 * member lists are memoised in-process, since navboxes are heavily shared
 * across a seed batch. This runs at seed time only; gameplay reads the
 * stored `Card.primaryCategory` value, which keeps holding "the card's
 * single collection set" whether it came from a navbox or the fallback.
 *
 * ## Ranking
 *
 * Candidates rank by the pageviews of their members *within the current
 * batch* (the same popularity philosophy as `popular.ts`), ties breaking
 * alphabetically. Member counts from `embeddedin` are a first-page proxy
 * (up to 500, redirects excluded) - enough to order candidates, never used
 * as set totals: totals always come from catalogue assignment.
 */

import { z } from 'zod';

import { fetchMediaWikiJson } from '../wikipedia';
import { primaryCategoryFor } from './popular';

/** Templates that are never collection sets, matched case-insensitively. */
export const STRUCTURAL_TEMPLATES: readonly string[] = [
  'Template:Authority control',
  'Template:Authority Control',
  'Template:Taxonbar',
  'Template:Short description',
  'Template:Use dmy dates',
  'Template:Use British English',
  'Template:Use American English',
  'Template:Good article',
  'Template:Featured article',
  'Template:Spoken Wikipedia',
  'Template:Commons category',
  'Template:Main',
  'Template:See also',
  'Template:Reflist',
];

/** True when a transcluded template title is structural, not a navbox. */
export function isStructuralTemplate(title: string): boolean {
  const lower = title.trim().toLowerCase();
  return STRUCTURAL_TEMPLATES.some((blocked) => blocked.toLowerCase() === lower);
}

/**
 * True when template wikitext invokes the Navbox metatemplate - either
 * directly (`{{Navbox …`) or through its Lua module (`{{#invoke:navbox …`,
 * which backs most modern navboxes). Sidebars, infoboxes and banners use
 * their own metatemplates, so this is what separates real navboxes from
 * the other chrome transcluded on every article.
 *
 * Known limitation: wrapper templates (e.g. `Template:1903 Nobel Prize
 * winners`, which only forwards parameters to a shared navbox template)
 * match neither form and are skipped - the category fallback covers those
 * articles instead.
 */
export function usesNavboxMetatemplate(wikitext: string): boolean {
  return /\{\{\s*(#invoke:\s*)?navbox[\s|}]/i.test(wikitext);
}

/**
 * Collection-set display name for a template title: strip the namespace,
 * unescape underscores.
 *
 * `Template:Nobel_laureates_in_Physics` → `Nobel laureates in Physics`.
 */
export function navboxSetName(templateTitle: string): string {
  return templateTitle
    .replace(/^(Template|Module):/i, '')
    .replace(/_/g, ' ')
    .trim();
}

/** Keep transcluded titles that could be navboxes (namespace + denylist). */
export function extractNavboxCandidates(transcludedTitles: readonly string[]): string[] {
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const raw of transcludedTitles) {
    const title = raw.trim();
    if (!title.toLowerCase().startsWith('template:')) continue;
    if (isStructuralTemplate(title)) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(title);
  }
  return candidates;
}

export interface NavboxCandidate {
  /** Full template title, e.g. `Template:Nobel laureates in Physics`. */
  template: string;
  /** Member article titles (namespace 0, redirects excluded, first page). */
  members: string[];
}

/**
 * Rank candidates by batch pageviews of their members - the same popularity
 * philosophy as category assignment, restricted to articles in the batch so
 * no per-member pageview calls are needed. Alphabetical tiebreak keeps
 * assignment deterministic.
 */
export function pickPrimaryNavbox(
  candidates: readonly NavboxCandidate[],
  batchPageviews: ReadonlyMap<string, number>,
): NavboxCandidate | null {
  let best: NavboxCandidate | null = null;
  let bestViews = -1;
  for (const candidate of candidates) {
    let views = 0;
    for (const member of candidate.members) {
      views += batchPageviews.get(member) ?? 0;
    }
    if (
      views > bestViews ||
      (views === bestViews && (best === null || candidate.template < best.template))
    ) {
      best = candidate;
      bestViews = views;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Live resolution (seed-time only)
// ---------------------------------------------------------------------------

const templatesSchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z.object({
            title: z.string(),
            templates: z.array(z.object({ title: z.string() })).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

const revisionsSchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z.object({
            title: z.string(),
            revisions: z
              .array(
                z.object({
                  slots: z
                    .object({ main: z.object({ content: z.string().optional() }) })
                    .optional(),
                }),
              )
              .optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

const embeddedinSchema = z.object({
  query: z
    .object({
      embeddedin: z.array(z.object({ title: z.string() })).optional(),
    })
    .optional(),
});

/** In-process memoisation: navboxes are heavily shared across a batch. */
const navboxCheckCache = new Map<string, boolean>();
const navboxMembersCache = new Map<string, string[]>();

/** Clear memoised navbox data (tests and re-seeds). */
export function clearNavboxCache(): void {
  navboxCheckCache.clear();
  navboxMembersCache.clear();
}

async function templateUsesNavbox(template: string): Promise<boolean> {
  const cached = navboxCheckCache.get(template);
  if (cached !== undefined) return cached;
  const data = await fetchMediaWikiJson(
    {
      prop: 'revisions',
      titles: template,
      rvprop: 'content',
      rvslots: 'main',
    },
    revisionsSchema,
  );
  const content = data.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content ?? '';
  const result = usesNavboxMetatemplate(content);
  navboxCheckCache.set(template, result);
  return result;
}

async function navboxMembers(template: string): Promise<string[]> {
  const cached = navboxMembersCache.get(template);
  if (cached !== undefined) return cached;
  const data = await fetchMediaWikiJson(
    {
      list: 'embeddedin',
      eititle: template,
      einamespace: '0',
      eilimit: '500',
      // NOTE: `nonredirects`, not `!redirects` - the latter is rejected
      // and the whole response loses its `query` member (verified live).
      eifilterredir: 'nonredirects',
    },
    embeddedinSchema,
  );
  const members = (data.query?.embeddedin ?? []).map((entry) => entry.title);
  navboxMembersCache.set(template, members);
  return members;
}

export interface PrimarySetResolution {
  /** Collection-set name: navbox-derived or category fallback. */
  name: string | null;
  /** Where the name came from. */
  source: 'navbox' | 'category' | null;
}

export interface ArticleForSets {
  wikiTitle: string;
  categories: readonly string[];
  pageviews: number;
}

/**
 * Resolve one article's collection set: real navboxes first (ranked by
 * batch member pageviews), category fallback when none qualifies.
 *
 * Network failures degrade to the fallback rather than failing the seed:
 * a missing set assignment is recoverable, a crashed seed run is not.
 */
export async function resolvePrimarySet(
  article: ArticleForSets,
  batchPageviews: ReadonlyMap<string, number>,
  categoryPopularity: ReadonlyMap<string, number>,
): Promise<PrimarySetResolution> {
  try {
    const data = await fetchMediaWikiJson(
      {
        prop: 'templates',
        titles: article.wikiTitle,
        tlnamespace: '10',
        tllimit: '500',
      },
      templatesSchema,
    );
    const transcluded = (data.query?.pages ?? []).flatMap((page) =>
      (page.templates ?? []).map((entry) => entry.title),
    );
    const candidates = extractNavboxCandidates(transcluded);

    const real: NavboxCandidate[] = [];
    for (const template of candidates) {
      if (await templateUsesNavbox(template)) {
        real.push({ template, members: await navboxMembers(template) });
      }
    }

    const winner = pickPrimaryNavbox(real, batchPageviews);
    if (winner) {
      return { name: navboxSetName(winner.template), source: 'navbox' };
    }
  } catch (error) {
    console.warn(
      `[navbox] resolution failed for "${article.wikiTitle}", falling back to categories:`,
      error instanceof Error ? error.message : String(error),
    );
  }

  const fallback = primaryCategoryFor(article.categories, categoryPopularity);
  return { name: fallback, source: fallback ? 'category' : null };
}
