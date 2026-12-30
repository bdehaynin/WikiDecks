/**
 * lib/server/guest-pack-claim.ts
 * ---------------------------------------------------------------------------
 * Gives the cards of a visitor's first pack to the account they just created.
 *
 * - **New accounts only:** both sign-up paths (the register route and a first
 *   Google sign-in) call this right after creating the row. An existing player
 *   never gets a pack this way, or signing out would be worth free cards.
 * - **Once:** the pack is marked claimed in the same transaction as the grant.
 * - **Counted:** it is the first of the 10 packs an account starts with, so
 *   opening before or after signing up is worth exactly the same.
 * - **Patient, and tried twice:** nothing else gives these cards later. In a crowd the
 *   default limit of 5 s cut 2 of 616 claims short, and those players lost their first pack.
 *   A second try cannot give the pack twice, because it is marked claimed with the grant.
 * - **Never fatal:** an account without its first five cards is a pity; a
 *   sign-up that fails because of them would be worse.
 *
 * Kept apart from `guest-packs.ts` because `lib/auth.ts` loads it everywhere,
 * and the pack opener is not needed there.
 */

import { createHash } from 'node:crypto';

import { BOOSTER_CAP } from '@/lib/boosters';
import { STANDARD_VARIANT } from '@/lib/cards/variants';
import { GUEST_PACK_COOKIE, GUEST_PACK_MAX_AGE_SECONDS, isGuestPackToken } from '@/lib/guest-pack';
import { COUNT_OPENED_PACK } from '@/lib/pack-unlock';
import { prisma } from '@/lib/prisma';
import { recordPackOpening } from '@/lib/server/guild-activity';
import { markFirstPulls, planPackCopies } from '@/lib/server/pack-copies';
import { DIRECT } from '@/lib/visit-source';

export function hashGuestPackToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Packs opened before this moment no longer wait for an account. */
export function guestPackCutoff(now: Date): Date {
  return new Date(now.getTime() - GUEST_PACK_MAX_AGE_SECONDS * 1000);
}

const CLAIM_TIMEOUT_MS = 15_000;

/** Returns how many cards the new account received. */
export async function claimGuestPack(
  userId: string,
  token: string | null,
  now = new Date(),
): Promise<number> {
  if (!isGuestPackToken(token)) return 0;
  const tokenHash = hashGuestPackToken(token);
  const claim = () =>
    prisma.$transaction(
      async (tx) => {
        const claimed = await tx.guestPack.updateMany({
          where: { tokenHash, claimedAt: null, createdAt: { gt: guestPackCutoff(now) } },
          data: { claimedAt: now },
        });
        if (claimed.count === 0) return 0;
        const pack = await tx.guestPack.findUniqueOrThrow({
          where: { tokenHash },
          select: { cardIds: true, shiny: true, source: true },
        });
        // The page forgets where a visit came from once it is reloaded or closed, and the
        // cards wait for weeks: the link that brought the first pack keeps the credit.
        if (pack.source && pack.source !== DIRECT) {
          await tx.user.updateMany({
            where: { id: userId, signupSource: DIRECT },
            data: { signupSource: pack.source },
          });
        }
        // A card can leave the catalogue while it waits.
        const known = new Set(
          (
            await tx.card.findMany({ where: { id: { in: pack.cardIds } }, select: { id: true } })
          ).map((card) => card.id),
        );
        const slots = pack.cardIds
          .map((id, index) => ({ id, isShiny: pack.shiny[index] ?? false }))
          .filter((slot) => known.has(slot.id));
        if (slots.length === 0) return 0;

        const copies = planPackCopies(
          userId,
          slots.map(({ id }) => ({ id })),
          slots.map(({ isShiny }) => ({ ...STANDARD_VARIANT, isShiny })),
        );
        await tx.user.update({
          where: { id: userId },
          // The date matters as much as the count: without one the stock reads as full.
          data: { freeBoosters: BOOSTER_CAP - 1, lastPackRefillAt: now, ...COUNT_OPENED_PACK },
        });
        await markFirstPulls(tx, userId, slots, now);
        await tx.userCard.createMany({ data: copies.data });
        await recordPackOpening(tx, userId, 'guest');
        return slots.length;
      },
      { timeout: CLAIM_TIMEOUT_MS },
    );
  try {
    try {
      return await claim();
    } catch {
      return await claim();
    }
  } catch (error) {
    console.error(
      '[guest-pack] giving the first pack to a new account failed:',
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}

/** For the Google sign-in callback, which is not handed the request. */
export async function claimGuestPackFromCookies(userId: string): Promise<number> {
  let token: string | null = null;
  try {
    const { cookies } = await import('next/headers');
    token = (await cookies()).get(GUEST_PACK_COOKIE)?.value ?? null;
  } catch {
    // Outside a request there is no visitor, so no pack either.
  }
  return claimGuestPack(userId, token);
}
