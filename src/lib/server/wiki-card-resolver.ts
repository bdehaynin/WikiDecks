/**
 * lib/server/wiki-card-resolver.ts
 * ---------------------------------------------------------------------------
 * On-demand card minting: any Wikipedia article becomes a playable card.
 *
 * `getOrCreateWikiCard` is the cache-aside front door: a `Card` row keyed
 * by canonical `wikiTitle` is returned immediately on a hit; on a miss the
 * article is built with the same `getCardProfile` pipeline the seed uses
 * (summary, metrics, stats, artwork precedence), persisted with `upsert`,
 * and its battle quiz is warmed in the shared cache - so the minted card
 * is instantly playable, tradable and quiz-ready like any seeded card.
 *
 * Deliberately *not* marked `server-only`: like `server/crafting.ts`, this
 * module is imported by unit tests with mocked Prisma/Wikipedia, which the
 * marker would forbid. It still only ever runs server-side (routes import
 * it; no client component may).
 *
 * Pack openings use this resolver for bounded Wikipedia discoveries. A new
 * article joins the indexed catalogue before a pack transaction and keeps its
 * natural rarity; pack code never changes its rarity to fit a requested slot.
 * The collection/crafting pickers still grid *owned* copies (an unowned
 * discovery belongs in the catalogue, not the binder).
 */

import { wikipediaArticleUrl } from '@/lib/card-details';
import { articleImageFileName, isArticleImage } from '@/lib/article-images';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { primaryCategoryFor } from '@/lib/categories/popular';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { isSensitiveArticle, showsUndressedMinor } from '@/lib/sensitivity';
import { prisma } from '@/lib/prisma';
import {
  createWikipediaRequestBudget,
  getImageFileCategories,
  IneligibleArticleError,
  isPlausibleTitle,
  MAX_WIKIPEDIA_CONCURRENCY,
  normalizeTitle,
  searchWikipediaTitles,
  WikipediaNotFoundError,
  withWikipediaRequestBudget,
  type CardProfile,
} from '@/lib/wikipedia';
import {
  getEnvironmentCardProfile as getCardProfile,
  getEnvironmentCardProfiles as getCardProfiles,
} from './environment-card-profiles';
import { getActiveSourceIndex } from './catalogue-source-index';

/** A minted (or found) card in the shape card grids render. */
export interface ResolvedWikiCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  extract: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  categories: string[];
  isSensitive: boolean;
}

export type ResolveWikiCardResult =
  | { kind: 'ok'; card: ResolvedWikiCard; created: boolean }
  | { kind: 'bad_title' }
  | { kind: 'limited' }
  | { kind: 'not_found'; title: string }
  | { kind: 'ineligible'; title: string; reason: string };

/** Hard cap: MediaWiki titles max out at 256 bytes; 200 chars stops abuse early. */
export const MAX_RESOLVE_TITLE_LENGTH = 200;

function toResolvedCard(row: {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  extract: string;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  pageviews: number;
  categories: string[];
  isSensitive: boolean;
}): ResolvedWikiCard {
  const art = resolveCardImage({
    wikiTitle: row.wikiTitle,
    customImageUrl: row.customImageUrl,
    imageUrl: row.imageUrl,
  });
  return {
    id: row.id,
    wikiTitle: row.wikiTitle,
    displayTitle: row.displayTitle,
    snippet: row.snippet,
    extract: row.extract,
    imageUrl: art.url,
    pageUrl: row.pageUrl ?? wikipediaArticleUrl(row.wikiTitle),
    rarity: row.rarity,
    rarityLabel: RARITY_LABELS[row.rarity],
    raritySlug: RARITY_SLUGS[row.rarity],
    atk: row.atk,
    def: row.def,
    power: computePower(row.atk, row.def, row.rarity),
    pageviews: row.pageviews,
    categories: row.categories,
    isSensitive: row.isSensitive,
  };
}

/**
 * Persist a fresh profile with the same shape (and guards) as the seed.
 * Exported so bulk catalogue growth (`server/catalogue-growth.ts`) can
 * reuse the sensitivity/category/quiz-warm pipeline instead of resolving
 * one title at a time through `getOrCreateWikiCard`, which would repeat the
 * metrics fetch `getCardProfiles` already batches.
 */
export async function persistProfile(
  profile: CardProfile,
  /**
   * Image file categories already fetched for this profile (bulk imports look them up for a
   * whole batch in one request). Omitted: looked up here, one request per card.
   */
  prefetched: {
    fileCategories?: readonly string[];
    /**
     * Warm the in-process battle quiz cache (default true). A bulk import running in its own
     * short-lived process passes false: the cache dies with the process, and the worker's
     * restricted database role cannot read trivia, so warming only cost a failing query.
     */
    warmQuiz?: boolean;
  } = {},
) {
  const description = profile.description.trim();
  const articleLead = profile.extract.trim().replace(/\s+/g, ' ');
  const fallbackSummary =
    articleLead.length <= 280
      ? articleLead
      : `${articleLead.slice(0, articleLead.lastIndexOf(' ', 280)).trimEnd()}…`;
  const snippet = description || fallbackSummary;
  // Article metadata judges the topic, the image's file-page categories
  // judge the picture actually shown: either source flags the card. The
  // file lookup degrades to [] on failure and never blocks the mint.
  const fileCategories =
    prefetched.fileCategories ??
    profile.imageFileCategories ??
    (await getImageFileCategories(profile));
  const isSensitive = isSensitiveArticle({
    wikiTitle: profile.wikiTitle,
    description: snippet,
    categories: profile.categories,
    fileCategories,
    fileName: articleImageFileName(profile.thumbnailUrl ?? profile.imageUrl ?? ''),
    extract: profile.extract,
  });
  const picture = showsUndressedMinor(fileCategories)
    ? null
    : (profile.thumbnailUrl ?? profile.imageUrl);
  // No batch context for popularity ranking on demand: the alphabetically
  // first non-maintenance category stands in until the next re-seed ranks
  // the full catalogue properly.
  const primaryCategory = primaryCategoryFor(profile.categories, new Map());
  // Every file page has categories (its licence at least), so none means that the lookup failed.
  // Then the stored picture stays, and so does its blur.
  const pictureUnread = picture !== null && !profile.isCustomArtwork && fileCategories.length === 0;
  const created = await prisma.card.upsert({
    where: { wikiTitle: profile.wikiTitle },
    create: {
      wikiTitle: profile.wikiTitle,
      displayTitle: profile.displayTitle,
      snippet,
      extract: profile.extract,
      imageUrl: picture,
      customImageUrl: profile.customImageUrl,
      isCustomArtwork: profile.isCustomArtwork,
      isSensitive,
      rarity: profile.rarity,
      articleBytes: profile.metrics?.sizeBytes,
      qScore: profile.qScore ?? 25,
      qualitySource: profile.qualitySource ?? 'fallback',
      revisionId: profile.revisionId ?? null,
      statsVersion: 2,
      statsSourceIndexId: profile.statsSourceIndexId ?? null,
      atk: profile.atk,
      def: profile.def,
      pageviews: profile.pageviews,
      categories: profile.categories,
      primaryCategory,
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
    update: {
      // Without a summary (Wikipedia did not answer), the text and picture already stored stay, blurred or not.
      ...(profile.degraded?.includes('summary')
        ? {}
        : {
            displayTitle: profile.displayTitle,
            snippet,
            extract: profile.extract,
            ...(pictureUnread ? {} : { imageUrl: picture }),
            ...(pictureUnread && !isSensitive ? {} : { isSensitive }),
          }),
      ...(profile.customImageUrl
        ? { customImageUrl: profile.customImageUrl, isCustomArtwork: true }
        : {}),
      rarity: profile.rarity,
      articleBytes: profile.metrics?.sizeBytes,
      // Without an answer about quality, the score read last time beats a guess.
      ...(profile.degraded?.includes('quality')
        ? {}
        : {
            qScore: profile.qScore ?? 25,
            qualitySource: profile.qualitySource ?? 'fallback',
            def: profile.def,
          }),
      revisionId: profile.revisionId ?? null,
      statsVersion: 2,
      statsSourceIndexId: profile.statsSourceIndexId ?? null,
      atk: profile.atk,
      pageviews: profile.pageviews,
      categories: profile.categories,
      ...(primaryCategory ? { primaryCategory } : {}),
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
  });

  if (prefetched.warmQuiz === false) return created;

  // Warm the battle quiz so the minted card is immediately playable: the
  // quiz derives from the stored article data every other card uses.
  // Lazy import: `./battles` carries the `server-only` marker, which must
  // not enter the static import graph (unit tests and non-RSC routes import
  // this module with mocked dependencies - vitest still intercepts dynamic
  // imports, so the mock in `wiki-card-resolver.test.ts` keeps working).
  const [{ getCachedQuiz }, { tacticalQuestionsForRarity }] = await Promise.all([
    import('./battles'),
    import('../battles'),
  ]);
  await getCachedQuiz(
    {
      id: created.id,
      displayTitle: created.displayTitle,
      atk: created.atk,
      def: created.def,
      pageviews: created.pageviews,
      snippet: created.snippet,
      categories: created.categories,
      rarity: created.rarity,
    },
    tacticalQuestionsForRarity(created.rarity),
    Math.random,
    null,
    // Warming only: a minted card gets trivia once it is played, not here,
    // or every pack opening would spend generation budget.
    { requestTrivia: false },
  );
  return created;
}

/**
 * Return the card for any Wikipedia title or slug, minting it on a miss.
 *
 * Slugs work because normalization turns underscores into spaces. On a
 * direct miss one live-search recovery is attempted (the top opensearch
 * hit), so near-miss capitalisation still lands somewhere sensible rather
 * than 404ing. Invalid titles, missing articles and ineligible pages
 * (disambiguations, stubs) resolve to typed failures, never exceptions -
 * except genuine upstream/network errors, which propagate to the route's
 * 500 like every other server failure.
 */
export async function getOrCreateWikiCard(
  titleOrSlug: string,
  /** Asked only before a new card is made; false stops there with `limited`. */
  mayCreate: () => Promise<boolean> = async () => true,
): Promise<ResolveWikiCardResult> {
  const normalized = normalizeTitle(titleOrSlug);
  if (
    !normalized ||
    normalized.length > MAX_RESOLVE_TITLE_LENGTH ||
    !isPlausibleTitle(normalized)
  ) {
    return { kind: 'bad_title' };
  }

  const existing = await prisma.card.findUnique({ where: { wikiTitle: normalized } });
  const sourceIndex = await getActiveSourceIndex();
  if (existing && (!sourceIndex || existing.statsSourceIndexId === sourceIndex.id)) {
    return { kind: 'ok', card: toResolvedCard(existing), created: false };
  }

  if (!existing && !(await mayCreate())) return { kind: 'limited' };

  let profile: CardProfile | null = null;
  try {
    profile = await getCardProfile(normalized);
  } catch (error) {
    if (error instanceof IneligibleArticleError) {
      return { kind: 'ineligible', title: normalized, reason: error.reason };
    }
    if (error instanceof WikipediaNotFoundError) {
      // Recovery, not magic: resolve the top live-search hit instead.
      const suggestions = await searchWikipediaTitles(normalized, 1).catch(() => []);
      const top = suggestions[0];
      if (!top) return { kind: 'not_found', title: normalized };
      try {
        profile = await getCardProfile(top.title);
      } catch {
        return { kind: 'not_found', title: normalized };
      }
    } else {
      throw error;
    }
  }
  if (!profile) return { kind: 'not_found', title: normalized };

  // The canonical title may differ from the request (redirects): a second
  // lookup keeps aliases from minting duplicates of stored cards.
  const stored = await prisma.card.findUnique({ where: { wikiTitle: profile.wikiTitle } });
  if (stored && (!sourceIndex || stored.statsSourceIndexId === sourceIndex.id)) {
    return { kind: 'ok', card: toResolvedCard(stored), created: false };
  }

  // A card never starts out blank: the player can ask again in a moment.
  if (!stored && profile.degraded?.includes('summary'))
    throw new Error('Wikipedia returned no summary for this article.');

  const created = await persistProfile(profile);
  return { kind: 'ok', card: toResolvedCard(created), created: !stored };
}

/** Wikipedia time one request may spend building several new cards at once. */
const BATCH_HYDRATION_BUDGET_MS = 25_000;

/** Progress callbacks for `getOrCreateWikiCards`; positions index the `requests` array. */
export interface ResolveWikiCardsProgress {
  /** A request reached its final outcome. Called once per request, as soon as it is known. */
  onResult?: (position: number, result: ResolveWikiCardResult) => void;
  /**
   * The artwork a new card will show is known, before the card itself is complete. Lets a
   * waiting client start loading the image while the remaining lookups finish.
   */
  onArtwork?: (position: number, imageUrl: string) => void;
}

/**
 * `getOrCreateWikiCard` for several titles at once, aligned with the input.
 *
 * Stored cards are found with one query. The rest are built together: one batched metrics
 * request, summaries and artwork from that same request, quality lookups in parallel, and
 * image screening in one or two requests, instead of about five requests per card through the
 * serial queue. Pass the source index's 30-day `views` when the caller has them; those titles
 * skip the pageviews request.
 *
 * Each new card is saved and reported through `progress.onResult` the moment it is complete,
 * so a caller can hand cards on one by one instead of waiting for the slowest.
 *
 * A title that cannot become a card (missing, ineligible, or failed upstream) resolves to
 * `not_found`; unlike the single lookup there is no live-search recovery, because pack
 * callers draw a replacement instead. A failure of the whole batch still throws.
 */
export async function getOrCreateWikiCards(
  requests: ReadonlyArray<{ title: string; views?: number | null }>,
  progress: ResolveWikiCardsProgress = {},
): Promise<ResolveWikiCardResult[]> {
  const results: ResolveWikiCardResult[] = requests.map(() => ({ kind: 'bad_title' }));
  const settled = new Set<number>();
  const settle = (position: number, result: ResolveWikiCardResult) => {
    if (settled.has(position)) return;
    settled.add(position);
    results[position] = result;
    progress.onResult?.(position, result);
  };

  const wanted: Array<{ position: number; title: string; views?: number | null }> = [];
  requests.forEach((request, position) => {
    const title = normalizeTitle(request.title);
    if (title && title.length <= MAX_RESOLVE_TITLE_LENGTH && isPlausibleTitle(title))
      wanted.push({ position, title, views: request.views });
    else settle(position, { kind: 'bad_title' });
  });
  if (wanted.length === 0) return results;

  const sourceIndex = await getActiveSourceIndex();
  const isCurrent = (row: { statsSourceIndexId: string | null }) =>
    !sourceIndex || row.statsSourceIndexId === sourceIndex.id;
  const stored = await prisma.card.findMany({
    where: { wikiTitle: { in: wanted.map((entry) => entry.title) } },
  });
  const storedByTitle = new Map(stored.map((row) => [row.wikiTitle, row]));
  const missing = wanted.filter((entry) => {
    const row = storedByTitle.get(entry.title);
    if (!row || !isCurrent(row)) return true;
    settle(entry.position, { kind: 'ok', card: toResolvedCard(row), created: false });
    return false;
  });
  if (missing.length === 0) return results;

  /** Saves one built card (or records that it could not be built) and reports it. */
  async function finish(entry: (typeof missing)[number], profile: CardProfile | null) {
    if (settled.has(entry.position)) return;
    if (!profile) return settle(entry.position, { kind: 'not_found', title: entry.title });
    // A canonical title may differ from the request (redirects): look it up too, so an alias
    // never mints a duplicate of a stored card.
    const row =
      storedByTitle.get(profile.wikiTitle) ??
      (profile.wikiTitle === entry.title
        ? undefined
        : ((await prisma.card.findUnique({ where: { wikiTitle: profile.wikiTitle } })) ??
          undefined));
    if (row && isCurrent(row))
      return settle(entry.position, { kind: 'ok', card: toResolvedCard(row), created: false });
    // A pack draws a replacement rather than hand out a card with no text.
    if (!row && profile.degraded?.includes('summary'))
      return settle(entry.position, { kind: 'not_found', title: entry.title });
    const created = await persistProfile(profile);
    settle(entry.position, { kind: 'ok', card: toResolvedCard(created), created: !row });
  }
  // One save at a time, in completion order: card inserts fire triggers that update shared
  // rows. A failed save stops the queue and is rethrown below.
  let saving: Promise<void> = Promise.resolve();
  const enqueue = (entry: (typeof missing)[number], profile: CardProfile | null) => {
    saving = saving.then(() => finish(entry, profile));
    saving.catch(() => undefined);
  };

  const knownPageviews = new Map<string, number>();
  for (const entry of missing)
    if (typeof entry.views === 'number') knownPageviews.set(entry.title, entry.views);
  const budget = createWikipediaRequestBudget({
    // The scheduler stops issuing requests 30 seconds before its deadline.
    deadline: Date.now() + 30_000 + BATCH_HYDRATION_BUDGET_MS,
    maxRequests: 20 + missing.length * 8,
    minIntervalMs: 60,
    concurrency: MAX_WIKIPEDIA_CONCURRENCY,
  });
  let profiles: Array<CardProfile | null>;
  try {
    profiles = await withWikipediaRequestBudget(budget, () =>
      getCardProfiles(
        missing.map((entry) => entry.title),
        {
          batchSummary: true,
          withImageFileCategories: true,
          prefetchRevisions: true,
          profileConcurrency: 8,
          qualityRetries: 1,
          ...(knownPageviews.size ? { knownPageviews } : {}),
          onProfile: (index, profile) => enqueue(missing[index]!, profile),
          ...(progress.onArtwork
            ? {
                onMetrics: (index, metrics) => {
                  const thumbnail = metrics?.batchedSummary?.thumbnailUrl;
                  if (thumbnail && isArticleImage(thumbnail))
                    progress.onArtwork!(missing[index]!.position, thumbnail);
                },
              }
            : {}),
        },
      ),
    );
  } catch (error) {
    // Let saves already queued finish (or surface their own failure) before deciding.
    await saving;
    // None of a batch's titles exists: the same outcome as each one missing on its own.
    if (!(error instanceof WikipediaNotFoundError)) throw error;
    profiles = missing.map(() => null);
  }
  // Anything the per-card callback did not deliver is finished from the returned list.
  missing.forEach((entry, index) => enqueue(entry, profiles[index] ?? null));
  await saving;
  return results;
}
