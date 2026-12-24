/**
 * lib/server/battle-decks.ts
 * ---------------------------------------------------------------------------
 * Saved Wiki Battle decks: up to `BATTLE_DECK_LIMIT` named sets of three
 * owned card copies, loaded into deck selection with one click.
 *
 * A deck stores copy ids only. Listing resolves them against the player's
 * collection: copies that are gone (traded, sold, dusted) drop out, and
 * copies that are busy (auction, another battle) are flagged with the
 * reason. Locking a deck in a battle re-checks everything on the server, so
 * these flags are guidance, not authorization.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import type { RarityTier } from '@/lib/scoring';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { BATTLE_UNAVAILABLE_LOCKS } from '@/lib/wiki-battle';
import { collectionLocks } from './collection-tools';

export const BATTLE_DECK_LIMIT = 10;
export const BATTLE_DECK_NAME_MAX = 40;
export const BATTLE_DECK_SIZE = 3;

export interface SavedDeckCard {
  userCardId: string;
  id: string;
  displayTitle: string;
  imageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  /** Why the copy cannot battle right now, or null when it can. */
  unavailable: string | null;
}

export interface SavedDeck {
  id: string;
  name: string;
  cards: SavedDeckCard[];
  /** Copies the player no longer owns. */
  missing: number;
  updatedAt: string;
}

export type DeckInput = { name: string; userCardIds: string[] };

export function parseDeckInput(
  body: unknown,
): { ok: true; input: DeckInput } | { ok: false; error: string } {
  const record = (body ?? {}) as { name?: unknown; userCardIds?: unknown };
  const name = typeof record.name === 'string' ? record.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, error: 'Give the deck a name.' };
  if (name.length > BATTLE_DECK_NAME_MAX) {
    return { ok: false, error: `Deck names are at most ${BATTLE_DECK_NAME_MAX} characters.` };
  }
  const ids = Array.isArray(record.userCardIds) ? record.userCardIds : [];
  if (
    ids.length !== BATTLE_DECK_SIZE ||
    !ids.every((id): id is string => typeof id === 'string' && id.length > 0 && id.length < 64) ||
    new Set(ids).size !== BATTLE_DECK_SIZE
  ) {
    return { ok: false, error: 'A deck is exactly three different cards.' };
  }
  return { ok: true, input: { name, userCardIds: ids } };
}

export async function listBattleDecks(userId: string): Promise<SavedDeck[]> {
  const decks = await prisma.battleDeck.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
  });
  const ids = [...new Set(decks.flatMap((deck) => deck.userCardIds))];
  const [copies, locks] = await Promise.all([
    prisma.userCard.findMany({
      where: { id: { in: ids }, userId },
      select: {
        id: true,
        inAuction: true,
        card: {
          select: {
            id: true,
            displayTitle: true,
            wikiTitle: true,
            imageUrl: true,
            customImageUrl: true,
            rarity: true,
            atk: true,
            def: true,
          },
        },
      },
    }),
    collectionLocks(prisma, ids),
  ]);
  const byId = new Map(copies.map((copy) => [copy.id, copy]));
  // A card offered in a trade can still battle.
  const lockById = new Map(
    locks
      .filter((lock) => BATTLE_UNAVAILABLE_LOCKS.includes(lock.reason))
      .map((lock) => [lock.userCardId, lock.reason]),
  );

  return decks.map((deck) => {
    const cards = deck.userCardIds.flatMap((id): SavedDeckCard[] => {
      const copy = byId.get(id);
      if (!copy) return [];
      return [
        {
          userCardId: id,
          id: copy.card.id,
          displayTitle: copy.card.displayTitle,
          imageUrl: resolveCardImage(copy.card).url,
          rarity: copy.card.rarity,
          atk: copy.card.atk,
          def: copy.card.def,
          unavailable: copy.inAuction ? 'Auction' : (lockById.get(id) ?? null),
        },
      ];
    });
    return {
      id: deck.id,
      name: deck.name,
      cards,
      missing: deck.userCardIds.length - cards.length,
      updatedAt: deck.updatedAt.toISOString(),
    };
  });
}

export type SaveDeckResult =
  { kind: 'ok'; deck: { id: string; name: string } } | { kind: 'not_owned' } | { kind: 'limit' };

/** Saves a deck, replacing the player's deck of the same name if there is one. */
export async function saveBattleDeck(userId: string, input: DeckInput): Promise<SaveDeckResult> {
  const owned = await prisma.userCard.count({
    where: { id: { in: input.userCardIds }, userId },
  });
  if (owned !== input.userCardIds.length) return { kind: 'not_owned' };

  return prisma.$transaction(async (tx) => {
    // Saves sent together would each count the decks before the others were added.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const existing = await tx.battleDeck.findUnique({
      where: { userId_name: { userId, name: input.name } },
      select: { id: true },
    });
    if (!existing && (await tx.battleDeck.count({ where: { userId } })) >= BATTLE_DECK_LIMIT) {
      return { kind: 'limit' } as const;
    }
    const deck = await tx.battleDeck.upsert({
      where: { userId_name: { userId, name: input.name } },
      create: { userId, name: input.name, userCardIds: input.userCardIds },
      update: { userCardIds: input.userCardIds },
      select: { id: true, name: true },
    });
    return { kind: 'ok', deck } as const;
  });
}

export async function deleteBattleDeck(userId: string, id: string): Promise<boolean> {
  const { count } = await prisma.battleDeck.deleteMany({ where: { id, userId } });
  return count > 0;
}
