/**
 * lib/server/wiki-card-resolver.ts
 * ---------------------------------------------------------------------------
 * On-demand card minting: `getOrCreateWikiCard` turns any Wikipedia topic
 * into a stored, playable card.
 *
 * Read-through cache: a stored row with the normalized title wins without
 * touching Wikipedia; on a miss the live pipeline (`getCardProfile` —
 * summary, pageviews, stats) builds the card and it is upserted by its
 * canonical title, so a retry after a rename converges instead of
 * duplicating. The sensitivity flag is computed from live metadata like
 * the seed does. Quizzes need no caching step: battle QCMs generate from
 * the stored card at play time (`getCachedQuiz`).
 *
 * Minting is deliberately *explicit* (the `POST /api/cards/discover`
 * action), never implicit in packs or search: packs draw from the bounded
 * catalogue (rarity economy, completion %, duplicate math all assume it),
 * and silent auto-creation would let bots bloat the database with junk
 * articles. See the route for the per-user mint rate limit.
 */

import 'server-only';

import { resolveCardImage } from '@/lib/artwork-overrides';
import { prisma } from '@/lib/prisma';
import { computePower, RARITY_LABELS, RARITY_SLUGS } from '@/lib/scoring';
import { isSensitiveArticle } from '@/lib/sensitivity';
import { getCardProfile, type CardProfile } from '@/lib/wikipedia';
import { resolveWikiCard, type WikiResolveOutcome } from '../wiki-resolve';

export interface ResolvedWikiCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: string;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  categories: string[];
  isSensitive: boolean;
}

type StoredCardRow = {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  customImageUrl: string | null;
  rarity: Parameters<typeof computePower>[2];
  atk: number;
  def: number;
  pageviews: number;
  categories: string[];
  pageUrl: string | null;
  isSensitive: boolean;
};

function toResolvedCard(row: StoredCardRow): ResolvedWikiCard {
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

const RESOLVER_CARD_SELECT = {
  id: true,
  wikiTitle: true,
  displayTitle: true,
  snippet: true,
  imageUrl: true,
  customImageUrl: true,
  rarity: true,
  atk: true,
  def: true,
  pageviews: true,
  categories: true,
  pageUrl: true,
  isSensitive: true,
} as const;

async function persistProfile(profile: CardProfile): Promise<StoredCardRow> {
  const isSensitive = isSensitiveArticle({
    wikiTitle: profile.wikiTitle,
    description: profile.description,
    categories: profile.categories,
  });
  return (await prisma.card.upsert({
    where: { wikiTitle: profile.wikiTitle },
    create: {
      wikiTitle: profile.wikiTitle,
      displayTitle: profile.displayTitle,
      snippet: profile.description,
      imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
      customImageUrl: profile.customImageUrl,
      isCustomArtwork: profile.isCustomArtwork,
      isSensitive,
      rarity: profile.rarity,
      atk: profile.atk,
      def: profile.def,
      pageviews: profile.pageviews,
      categories: profile.categories,
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
    update: {
      displayTitle: profile.displayTitle,
      snippet: profile.description,
      imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
      ...(profile.customImageUrl
        ? { customImageUrl: profile.customImageUrl, isCustomArtwork: true }
        : {}),
      isSensitive,
      rarity: profile.rarity,
      atk: profile.atk,
      def: profile.def,
      pageviews: profile.pageviews,
      categories: profile.categories,
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
    select: RESOLVER_CARD_SELECT,
  })) as StoredCardRow;
}

export type ResolveWikiCardResult =
  | { kind: 'cached'; card: ResolvedWikiCard }
  | { kind: 'created'; card: ResolvedWikiCard }
  | { kind: 'invalid_title' }
  | { kind: 'not_found'; title: string }
  | { kind: 'ineligible'; title: string; reason: string };

/**
 * Resolve one Wikipedia topic to a stored, playable card — from the
 * database when present, minted from live Wikimedia APIs when absent.
 */
export async function getOrCreateWikiCard(titleOrSlug: string): Promise<ResolveWikiCardResult> {
  const outcome: WikiResolveOutcome = await resolveWikiCard(
    {
      findExisting: async (normalizedTitle) =>
        prisma.card.findUnique({
          where: { wikiTitle: normalizedTitle },
          select: { id: true, wikiTitle: true },
        }),
      fetchProfile: (normalizedTitle) => getCardProfile(normalizedTitle),
      persist: persistProfile,
    },
    titleOrSlug,
  );

  switch (outcome.status) {
    case 'cached':
    case 'created': {
      const row = await prisma.card.findUnique({
        where: { id: outcome.card.id },
        select: RESOLVER_CARD_SELECT,
      });
      // Deleted between lookup and read (nothing deletes `Card` rows at
      // runtime, so this is unreachable in practice — kept as a 404).
      if (!row) return { kind: 'not_found', title: outcome.card.wikiTitle };
      const card = toResolvedCard(row as StoredCardRow);
      return outcome.status === 'cached' ? { kind: 'cached', card } : { kind: 'created', card };
    }
    case 'invalid_title':
      return { kind: 'invalid_title' };
    case 'not_found':
      return { kind: 'not_found', title: outcome.title };
    case 'ineligible':
      return { kind: 'ineligible', title: outcome.title, reason: outcome.reason };
  }
}
