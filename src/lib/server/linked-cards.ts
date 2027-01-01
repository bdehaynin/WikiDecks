import 'server-only';
import { unstable_cache } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import { readArticleLinks } from '@/lib/article-links';
import {
  LINKED_MIN_SCORE,
  linkScore,
  sharedSubjects,
  SIMILAR_ARTICLES,
  type LinkSignals,
} from '@/lib/link-score';
import {
  LINKED_CARDS_MAX,
  ownedFirst,
  titleVariants,
  type LinkedCardView,
} from '@/lib/linked-cards';
import type { RarityTier } from '@/lib/scoring';

const sourceSchema = z.object({
  query: z.object({
    pages: z.array(
      z
        .object({
          title: z.string(),
          revisions: z
            .array(z.object({ slots: z.object({ main: z.object({ content: z.string() }) }) }))
            .optional(),
        })
        .passthrough(),
    ),
  }),
});

/** `query` is required: a busy search answers 200 with only an `error`, which must not be kept. */
const searchSchema = z.object({
  query: z.object({ search: z.array(z.object({ title: z.string() })) }),
});

const redirectsSchema = z.object({
  query: z.object({
    redirects: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
  }),
});

type RelatedArticle = LinkSignals & { title: string };

/** Most linked titles kept per article, and the most Wikipedia resolves in one request. */
const LINKS_KEPT = 150;
const REDIRECTS_PER_REQUEST = 50;

type WeighedLink = Omit<RelatedArticle, 'similarRank'>;

/** What an article's own text links to, closest first. */
async function readLinks(title: string): Promise<WeighedLink[]> {
  // Not kept in memory: a long article's source is over 300 kB, and the result is cached below.
  const source = await fetchMediaWikiJson(
    { prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: title, redirects: '1' },
    sourceSchema,
    { cache: false },
  );
  const links = readArticleLinks(
    source.query.pages[0]?.revisions?.[0]?.slots.main.content ?? '',
    title,
  )
    .map((link) => ({ link, score: linkScore({ ...link, similarRank: null }, 0) }))
    .sort((a, b) => b.score - a.score || a.link.order - b.link.order)
    .slice(0, LINKS_KEPT)
    .map(({ link }) => link);
  if (!links.length) return [];

  // Texts often link through an old or short name: "ZeratoR" is the article "Zerator".
  const resolved = await fetchMediaWikiJson(
    {
      titles: links
        .slice(0, REDIRECTS_PER_REQUEST)
        .map((link) => link.title)
        .join('|'),
      redirects: '1',
    },
    redirectsSchema,
    { cache: false },
  );
  const target = new Map((resolved.query.redirects ?? []).map((r) => [r.from, r.to]));
  const merged = new Map<string, WeighedLink>();
  for (const { lead, common, fact, seeAlso, mentions, title: name } of links) {
    const to = target.get(name) ?? name;
    const known = merged.get(to);
    merged.set(to, {
      title: to,
      lead: lead || !!known?.lead,
      common: common && (known?.common ?? true),
      fact: fact || !!known?.fact,
      seeAlso: seeAlso || !!known?.seeAlso,
      mentions: Math.max(mentions, known?.mentions ?? 0),
    });
  }
  return [...merged.values()];
}

/** The articles Wikipedia's search finds most alike, the most alike first. */
async function readSimilar(title: string): Promise<string[]> {
  const found = await fetchMediaWikiJson(
    {
      list: 'search',
      srsearch: `morelike:${title}`,
      srlimit: String(SIMILAR_ARTICLES),
      srprop: '',
    },
    searchSchema,
    { cache: false },
  );
  return found.query.search.map((result) => result.title);
}

/** Kept a month for every player: articles change slowly. A failure is never kept. */
const MONTH = { revalidate: 30 * 24 * 60 * 60 };

const reading = new Map<string, Promise<ReadonlyMap<string, RelatedArticle>>>();

/**
 * Every article this one may be linked to, before the catalogue is asked. Two who ask at once
 * share one read: a deck locked while its picker still waits for the same articles joined the
 * back of the queue to Wikipedia.
 */
function relatedArticles(wikiTitle: string): Promise<ReadonlyMap<string, RelatedArticle>> {
  const title = spaced(wikiTitle);
  const known = reading.get(title);
  if (known) return known;
  const read = readRelatedArticles(title).finally(() => reading.delete(title));
  reading.set(title, read);
  return read;
}

async function readRelatedArticles(title: string): Promise<Map<string, RelatedArticle>> {
  const [links, similar] = await Promise.all([
    unstable_cache(() => readLinks(title), ['article-links-v2', title], MONTH)(),
    // The search is sometimes too busy to answer: ask once more, then the article's own links do.
    unstable_cache(
      () => readSimilar(title).catch(() => readSimilar(title)),
      ['similar-articles-v1', title],
      MONTH,
    )().catch((error) => {
      console.error('[linked-cards] similar articles failed:', error);
      return [] as string[];
    }),
  ]);
  const related = new Map<string, RelatedArticle>(
    links.map((link) => [link.title, { ...link, similarRank: null }]),
  );
  similar.forEach((name, index) => {
    const known = related.get(name) ?? {
      title: name,
      lead: false,
      common: false,
      fact: false,
      seeAlso: false,
      mentions: 0,
    };
    related.set(name, { ...known, similarRank: index + 1 });
  });
  related.delete(title);
  return related;
}

const spaced = (title: string) => title.replace(/_/g, ' ').trim();

interface LinkableCard {
  wikiTitle: string;
  categories: string[];
}

/** Score between a card and another its article may be linked to; 0 when nothing ties them. */
function scoreFor(
  card: LinkableCard,
  other: LinkableCard,
  related: ReadonlyMap<string, RelatedArticle>,
): number {
  const signals = related.get(spaced(other.wikiTitle));
  return signals ? linkScore(signals, sharedSubjects(card.categories, other.categories)) : 0;
}

/**
 * Catalogue cards closely tied to this card's article, closest first, with
 * which of them the viewer owns. Sensitive cards are left out so the list
 * never shows a title the card faces would blur.
 */
export async function linkedCards(cardId: string, viewerId: string | null) {
  const card = await prisma.card.findUnique({
    where: { id: cardId },
    select: { id: true, wikiTitle: true, categories: true },
  });
  if (!card) return null;
  const related = await relatedArticles(card.wikiTitle);
  if (!related.size) return { total: 0, owned: 0, cards: [] as LinkedCardView[] };
  const matches = await prisma.card.findMany({
    where: {
      wikiTitle: { in: titleVariants(related.keys()) },
      isSensitive: false,
      id: { not: card.id },
    },
    select: { id: true, wikiTitle: true, displayTitle: true, rarity: true, categories: true },
  });
  const linked = matches
    .map((match) => ({ match, score: scoreFor(card, match, related) }))
    .filter(({ score }) => score >= LINKED_MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.match.displayTitle.localeCompare(b.match.displayTitle))
    .slice(0, LINKED_CARDS_MAX)
    .map(({ match }) => match);
  const ownedIds = viewerId
    ? new Set(
        (
          await prisma.userCard.findMany({
            where: { userId: viewerId, cardId: { in: linked.map((m) => m.id) } },
            select: { cardId: true },
            distinct: ['cardId'],
          })
        ).map((row) => row.cardId),
      )
    : new Set<string>();
  const views = linked.map((m): LinkedCardView => ({
    id: m.id,
    displayTitle: m.displayTitle,
    rarity: m.rarity as RarityTier,
    owned: ownedIds.has(m.id),
  }));
  return {
    total: views.length,
    owned: views.filter((v) => v.owned).length,
    cards: ownedFirst(views),
  };
}

/**
 * Which cards of a short list (a battle deck) are linked to another one in it.
 * The same rule as the list on a card, read from either side, so every card
 * that list shows earns the bonus. Titles come back with spaces.
 */
export async function linkedTitles(cards: LinkableCard[]): Promise<Set<string>> {
  const linked = new Set<string>();
  const deck = [...new Map(cards.map((card) => [spaced(card.wikiTitle), card])).values()];
  if (deck.length < 2) return linked;
  await Promise.all(
    deck.map(async (card) => {
      const related = await relatedArticles(card.wikiTitle);
      for (const other of deck) {
        if (other === card || scoreFor(card, other, related) < LINKED_MIN_SCORE) continue;
        linked.add(spaced(card.wikiTitle));
        linked.add(spaced(other.wikiTitle));
      }
    }),
  );
  return linked;
}

/** Catalogue card ids (at most three) linked to another card in the list. */
export async function linkedDeckCardIds(cardIds: string[]): Promise<string[]> {
  const cards = await prisma.card.findMany({
    where: { id: { in: cardIds } },
    select: { id: true, wikiTitle: true, categories: true },
  });
  const linked = await linkedTitles(cards);
  return cards.filter((card) => linked.has(spaced(card.wikiTitle))).map((card) => card.id);
}

export type LinkedCards = NonNullable<Awaited<ReturnType<typeof linkedCards>>>;
