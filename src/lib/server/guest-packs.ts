/**
 * lib/server/guest-packs.ts
 * ---------------------------------------------------------------------------
 * Opens and re-reads the one free pack a visitor gets without an account.
 *
 * The draw is a Standard Booster with one Super Rare or better. The result is stored under the
 * SHA-256 of a random token that only the visitor's browser holds, so the
 * same browser always sees the same five cards and cannot roll again.
 */

import { randomBytes, randomUUID } from 'node:crypto';

import { STANDARD_VARIANT } from '@/lib/cards/variants';
import { isGuestPackToken, type GuestPackState } from '@/lib/guest-pack';
import {
  FIRST_PACK_GUARANTEED_MINIMUM,
  STANDARD_BOOSTER_DEFINITION,
  type PackOpening,
} from '@/lib/packs';
import { prisma } from '@/lib/prisma';
import { getCardsByIds } from '@/lib/server/cards';
import { guestPackCutoff, hashGuestPackToken } from '@/lib/server/guest-pack-claim';
import { openStandardBooster } from '@/lib/server/pack-opener';

/** Rows say nothing about a person; they stay a while to count how many packs were kept. */
const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** Share of openings that also prune old rows. */
const PRUNE_PROBABILITY = 0.02;

export async function readGuestPack(
  token: string | null | undefined,
  now = new Date(),
): Promise<GuestPackState> {
  if (!isGuestPackToken(token)) return { kind: 'none' };
  const pack = await prisma.guestPack.findUnique({
    where: { tokenHash: hashGuestPackToken(token) },
    select: { id: true, cardIds: true, shiny: true, createdAt: true, claimedAt: true },
  });
  if (!pack) return { kind: 'none' };
  if (pack.claimedAt) return { kind: 'claimed' };
  if (pack.createdAt <= guestPackCutoff(now)) return { kind: 'none' };

  const cards = await getCardsByIds(pack.cardIds);
  if (cards.length === 0) return { kind: 'none' };
  const rarities = cards.map((card) => card.rarity);
  return {
    kind: 'waiting',
    opening: {
      pack: STANDARD_BOOSTER_DEFINITION,
      seed: pack.id,
      cards,
      requestedRarities: rarities,
      deliveredRarities: rarities,
      variants: cards.map((card) => ({
        ...STANDARD_VARIANT,
        isShiny: pack.shiny[pack.cardIds.indexOf(card.id)] ?? false,
      })),
      downgraded: false,
      source: 'database',
      notice: null,
    },
  };
}

/** Draws and stores a new pack. Null when the catalogue has no cards to give. */
export async function openGuestPack(
  source: string | null = null,
  now = new Date(),
): Promise<{ token: string; opening: PackOpening } | null> {
  const opening = await openStandardBooster(randomUUID(), FIRST_PACK_GUARANTEED_MINIMUM);
  if (opening.source !== 'database' || opening.cards.length === 0) return null;

  const token = randomBytes(32).toString('base64url');
  await prisma.guestPack.create({
    data: {
      tokenHash: hashGuestPackToken(token),
      cardIds: opening.cards.map((card) => card.id),
      shiny: opening.cards.map((_, index) => opening.variants[index]?.isShiny ?? false),
      source,
      createdAt: now,
    },
  });
  if (Math.random() < PRUNE_PROBABILITY) {
    // Housekeeping: the visitor's pack is saved, so a failure here is not theirs.
    await prisma.guestPack
      .deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RETENTION_MS) } } })
      .catch((error: unknown) => console.error('[guest-pack] pruning failed:', error));
  }
  return { token, opening };
}
