import 'server-only';

/**
 * lib/server/chat-cards.ts
 * ---------------------------------------------------------------------------
 * The cards shown in a page of chat messages. An open chat asks every few seconds: the whole page
 * costs one read, and none when nobody shows a card.
 */

import { resolveCardImage } from '@/lib/artwork-overrides';
import { cardLinkIn, type ChatCard } from '@/lib/chat-card';
import { prisma } from '@/lib/prisma';

/** Each message with the card its link points to. `host`: the address the chat was asked at. */
export async function withChatCards<T extends { content: string }>(
  messages: readonly T[],
  host: string,
): Promise<(T & { card?: ChatCard })[]> {
  const links = messages.map((message) => cardLinkIn(message.content, host)?.cardId);
  const ids = [...new Set(links.filter((id) => id !== undefined))];
  if (!ids.length) return [...messages];

  const rows = await prisma.card.findMany({
    where: { id: { in: ids } },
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
  const cards = new Map(
    rows.map((row): [string, ChatCard] => [
      row.id,
      {
        id: row.id,
        displayTitle: row.displayTitle,
        rarity: row.rarity,
        imageUrl: resolveCardImage(row).url,
        isSensitive: row.isSensitive,
      },
    ]),
  );
  return messages.map((message, index) => {
    const card = cards.get(links[index] ?? '');
    return card ? { ...message, card } : message;
  });
}
