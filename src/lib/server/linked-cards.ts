import 'server-only';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { fetchMediaWikiJson } from '@/lib/wikipedia';
import {
  LINK_FETCH_LIMIT,
  LINKED_CARDS_SHOWN,
  linkDirection,
  sortLinkedCards,
  titleVariants,
  type LinkedCardView,
} from '@/lib/linked-cards';
import type { RarityTier } from '@/lib/scoring';

const linksSchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z
            .object({
              links: z.array(z.object({ title: z.string() })).optional(),
            })
            .passthrough(),
        )
        .optional(),
    })
    .optional(),
});

const backlinksSchema = z.object({
  query: z.object({ backlinks: z.array(z.object({ title: z.string() })).optional() }).optional(),
});

/** Article titles this article links to, and those that link to it (main namespace). */
async function articleLinks(title: string) {
  const [out, into] = await Promise.all([
    fetchMediaWikiJson(
      { prop: 'links', titles: title, plnamespace: '0', pllimit: String(LINK_FETCH_LIMIT) },
      linksSchema,
    ),
    fetchMediaWikiJson(
      {
        list: 'backlinks',
        bltitle: title,
        blnamespace: '0',
        blfilterredir: 'nonredirects',
        bllimit: String(LINK_FETCH_LIMIT),
      },
      backlinksSchema,
    ),
  ]);
  const outgoing = new Set(
    (out.query?.pages ?? []).flatMap((p) => (p.links ?? []).map((l) => l.title)),
  );
  const incoming = new Set((into.query?.backlinks ?? []).map((l) => l.title));
  return { outgoing, incoming };
}

/**
 * Catalogue cards whose articles link to this card's article, or that it
 * links to, with which of them the viewer owns. Sensitive cards are left out
 * so the list never shows a title the card faces would blur.
 */
export async function linkedCards(cardId: string, viewerId: string | null) {
  const card = await prisma.card.findUnique({
    where: { id: cardId },
    select: { id: true, wikiTitle: true, isSensitive: true },
  });
  if (!card) return null;
  const { outgoing, incoming } = await articleLinks(card.wikiTitle.replace(/_/g, ' '));
  const titles = titleVariants([...outgoing, ...incoming]);
  if (!titles.length) return { total: 0, owned: 0, cards: [] as LinkedCardView[] };
  const matches = await prisma.card.findMany({
    where: { wikiTitle: { in: titles }, isSensitive: false, id: { not: card.id } },
    select: { id: true, wikiTitle: true, displayTitle: true, rarity: true },
  });
  const ownedIds = viewerId
    ? new Set(
        (
          await prisma.userCard.findMany({
            where: { userId: viewerId, cardId: { in: matches.map((m) => m.id) } },
            select: { cardId: true },
            distinct: ['cardId'],
          })
        ).map((row) => row.cardId),
      )
    : new Set<string>();
  const views = matches.flatMap((m): LinkedCardView[] => {
    const direction = linkDirection(m.wikiTitle, outgoing, incoming);
    return direction
      ? [
          {
            id: m.id,
            displayTitle: m.displayTitle,
            rarity: m.rarity as RarityTier,
            direction,
            owned: ownedIds.has(m.id),
          },
        ]
      : [];
  });
  return {
    total: views.length,
    owned: views.filter((v) => v.owned).length,
    cards: sortLinkedCards(views).slice(0, LINKED_CARDS_SHOWN),
  };
}

const deckLinksSchema = z.object({
  query: z
    .object({
      pages: z
        .array(
          z
            .object({
              title: z.string(),
              links: z.array(z.object({ title: z.string() })).optional(),
            })
            .passthrough(),
        )
        .optional(),
    })
    .optional(),
});

/**
 * Which of these articles link to, or are linked from, another article in the
 * same short list (a battle deck). One request: each page's links are read
 * only toward the other titles. Titles come back with spaces.
 */
export async function linkedTitles(titles: string[]): Promise<Set<string>> {
  const keys = [...new Set(titles.map((t) => t.replace(/_/g, ' ').trim()).filter(Boolean))];
  const linked = new Set<string>();
  if (keys.length < 2) return linked;
  const data = await fetchMediaWikiJson(
    {
      prop: 'links',
      titles: keys.join('|'),
      pltitles: keys.join('|'),
      plnamespace: '0',
      pllimit: 'max',
    },
    deckLinksSchema,
  );
  for (const page of data.query?.pages ?? []) {
    for (const link of page.links ?? []) {
      if (link.title !== page.title && keys.includes(link.title) && keys.includes(page.title)) {
        linked.add(page.title);
        linked.add(link.title);
      }
    }
  }
  return linked;
}

/** Catalogue card ids (at most three) linked to another card in the list. */
export async function linkedDeckCardIds(cardIds: string[]): Promise<string[]> {
  const cards = await prisma.card.findMany({
    where: { id: { in: cardIds } },
    select: { id: true, wikiTitle: true },
  });
  const linked = await linkedTitles(cards.map((c) => c.wikiTitle));
  return cards.filter((c) => linked.has(c.wikiTitle.replace(/_/g, ' '))).map((c) => c.id);
}

export type LinkedCards = NonNullable<Awaited<ReturnType<typeof linkedCards>>>;
