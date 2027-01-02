import { prisma } from '@/lib/prisma';
import { discoveryFlags, withDiscoveryFlags } from '@/lib/discoveries';
import { friendsWishing } from './friends-want';

/**
 * Marks the pulled cards the player did not own yet ("New") and the ones
 * nobody had pulled before ("World first"), and names a friend who wishes for
 * one. Read-only and best-effort: run it before the grant, and if the lookup
 * fails the pack opens without markers.
 */
export async function flagDiscoveries<T extends { id: string }>(
  userId: string,
  cards: readonly T[],
): Promise<T[]> {
  const ids = [...new Set(cards.map((card) => card.id))];
  if (ids.length === 0) return [...cards];
  try {
    const [owned, pulled, wanted] = await Promise.all([
      prisma.userCard.findMany({
        where: { userId, cardId: { in: ids } },
        select: { cardId: true },
        distinct: ['cardId'],
      }),
      prisma.card.findMany({
        where: { id: { in: ids }, firstPulledAt: { not: null } },
        select: { id: true },
      }),
      friendsWishing(userId, ids).catch(() => new Map<string, string[]>()),
    ]);
    if (!Array.isArray(owned) || !Array.isArray(pulled)) return [...cards];
    const flags = discoveryFlags(
      cards.map((card) => card.id),
      new Set(owned.map((row) => row.cardId)),
      new Set(pulled.map((row) => row.id)),
    );
    return withDiscoveryFlags(cards, flags).map((card) => {
      const [name, ...others] = wanted.get(card.id) ?? [];
      return name ? { ...card, wantedBy: { name, others: others.length } } : card;
    });
  } catch {
    return [...cards];
  }
}

/**
 * Title-keyed variant for the streamed themed pack, whose cards are shown
 * before they exist as rows. Returns the titles the player owns and the
 * titles somebody has already pulled; any failure returns empty sets with
 * `ok: false` so the caller shows no markers rather than wrong ones.
 */
export async function discoveryTitleSets(
  userId: string,
  titles: readonly string[],
): Promise<{ ok: boolean; owned: Set<string>; pulled: Set<string> }> {
  const unique = [...new Set(titles)];
  if (unique.length === 0) return { ok: true, owned: new Set(), pulled: new Set() };
  try {
    const [owned, pulled] = await Promise.all([
      prisma.userCard.findMany({
        where: { userId, card: { wikiTitle: { in: unique } } },
        select: { card: { select: { wikiTitle: true } } },
      }),
      prisma.card.findMany({
        where: { wikiTitle: { in: unique }, firstPulledAt: { not: null } },
        select: { wikiTitle: true },
      }),
    ]);
    if (!Array.isArray(owned) || !Array.isArray(pulled)) {
      return { ok: false, owned: new Set(), pulled: new Set() };
    }
    return {
      ok: true,
      owned: new Set(owned.map((row) => row.card.wikiTitle)),
      pulled: new Set(pulled.map((row) => row.wikiTitle)),
    };
  } catch {
    return { ok: false, owned: new Set(), pulled: new Set() };
  }
}
