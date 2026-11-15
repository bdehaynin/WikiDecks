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

import { resolveCardImage } from '@/lib/artwork-overrides';
import { primaryCategoryFor } from '@/lib/categories/popular';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { isSensitiveArticle } from '@/lib/sensitivity';
import { prisma } from '@/lib/prisma';
import {
  getImageFileCategories,
  IneligibleArticleError,
  isPlausibleTitle,
  normalizeTitle,
  searchWikipediaTitles,
  WikipediaNotFoundError,
  type CardProfile,
} from '@/lib/wikipedia';
import { getEnvironmentCardProfile as getCardProfile } from './environment-card-profiles';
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
    pageUrl: row.pageUrl ?? `https://en.wikipedia.org/wiki/${row.wikiTitle.replace(/ /g, '_')}`,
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
  prefetched: { fileCategories?: readonly string[] } = {},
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
    extract: profile.extract,
  });
  // No batch context for popularity ranking on demand: the alphabetically
  // first non-maintenance category stands in until the next re-seed ranks
  // the full catalogue properly.
  const primaryCategory = primaryCategoryFor(profile.categories, new Map());
  const created = await prisma.card.upsert({
    where: { wikiTitle: profile.wikiTitle },
    create: {
      wikiTitle: profile.wikiTitle,
      displayTitle: profile.displayTitle,
      snippet,
      extract: profile.extract,
      imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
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
      displayTitle: profile.displayTitle,
      snippet,
      extract: profile.extract,
      imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
      ...(profile.customImageUrl
        ? { customImageUrl: profile.customImageUrl, isCustomArtwork: true }
        : {}),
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
      ...(primaryCategory ? { primaryCategory } : {}),
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
  });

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
  getCachedQuiz(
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
export async function getOrCreateWikiCard(titleOrSlug: string): Promise<ResolveWikiCardResult> {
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

  const created = await persistProfile(profile);
  return { kind: 'ok', card: toResolvedCard(created), created: !stored };
}
