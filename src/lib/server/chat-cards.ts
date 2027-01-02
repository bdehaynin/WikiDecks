import 'server-only';

/**
 * lib/server/chat-cards.ts
 * ---------------------------------------------------------------------------
 * The cards shown in a page of chat messages, by their own link or their article's on Wikipedia. An open chat asks every few seconds: the whole page
 * costs one read, and none when nobody shows a card.
 */

import { resolveCardImage } from '@/lib/artwork-overrides';
import { articleIn, cardLinkIn, type ChatCard } from '@/lib/chat-card';
import { prisma } from '@/lib/prisma';

/** Each message with the card its link points to. `host`: the address the chat was asked at. */
export async function withChatCards<T extends { content: string }>(
  messages: readonly T[],
  host: string,
): Promise<(T & { card?: ChatCard })[]> {
  const links = messages.map(({ content }) => {
    const id = cardLinkIn(content, host)?.cardId;
    return id ? { id, titles: [] } : { id: '', titles: articleIn(content)?.titles ?? [] };
  });
  const ids = [...new Set(links.flatMap(({ id }) => id || []))];
  const titles = [...new Set(links.flatMap((link) => link.titles))];
  if (!ids.length && !titles.length) return [...messages];

  const rows = await prisma.card.findMany({
    where: titles.length
      ? { OR: [{ id: { in: ids } }, { wikiTitle: { in: titles } }] }
      : { id: { in: ids } },
    select: {
      id: true,
      wikiTitle: true,
      displayTitle: true,
      rarity: true,
      imageUrl: true,
      customImageUrl: true,
      isSensitive: true,
    },
  });
  return messages.map((message, index) => {
    const { id, titles: named } = links[index]!;
    const row =
      rows.find((one) => one.id === id) ??
      named.flatMap((title) => rows.find((one) => one.wikiTitle === title) ?? [])[0];
    if (!row) return message;
    const card: ChatCard = {
      id: row.id,
      displayTitle: row.displayTitle,
      rarity: row.rarity,
      imageUrl: resolveCardImage(row).url,
      isSensitive: row.isSensitive,
    };
    return { ...message, card };
  });
}
